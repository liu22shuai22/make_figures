import json
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import api
import auth
import request_limits
from assistant import chat_loop, draft_store, mcp_client, mcp_registry, session_store
from assistant.policy import check_access
from assistant.types import TurnContext
from request_scope import RequestScope, current_scope

FAKE_STDIO = r'''
import json, sys
for line in sys.stdin:
    msg = json.loads(line)
    mid = msg.get("id")
    method = msg.get("method")
    if mid is None:
        continue
    if method == "initialize":
        result = {"protocolVersion": "2025-03-26", "capabilities": {"tools": {}}, "serverInfo": {"name": "fake"}}
    elif method == "tools/list":
        result = {"tools": [{"name": "echo", "description": "回声", "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}}}}]}
    elif method == "tools/call":
        text = ((msg.get("params") or {}).get("arguments") or {}).get("text") or ""
        result = {"content": [{"type": "text", "text": "stdio:" + text}]}
    else:
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "no"}}) + "\n")
        sys.stdout.flush()
        continue
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": mid, "result": result}) + "\n")
    sys.stdout.flush()
'''

ER = {
    "title": "选课",
    "entities": [{"name": "学生", "attrs": ["*学号"]}],
    "relations": [],
}


class _FakeHttp(BaseHTTPRequestHandler):
    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        msg = json.loads(self.rfile.read(length) or b"{}")
        mid = msg.get("id")
        method = msg.get("method")
        if mid is None:
            self.send_response(202)
            self.end_headers()
            return
        if method == "initialize":
            result = {"protocolVersion": "2025-03-26", "capabilities": {"tools": {}}, "serverInfo": {"name": "fake-http"}}
        elif method == "tools/list":
            result = {"tools": [{"name": "echo", "description": "回声",
                                 "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}}}}]}
        elif method == "tools/call":
            text = ((msg.get("params") or {}).get("arguments") or {}).get("text") or ""
            result = {"content": [{"type": "text", "text": "http:" + text}]}
        else:
            body = json.dumps({"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "no"}}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        body = json.dumps({"jsonrpc": "2.0", "id": mid, "result": result}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_args):
        return


class McpClientTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.stdio = root / "fake_mcp.py"
        self.stdio.write_text(FAKE_STDIO, encoding="utf-8")
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), _FakeHttp)
        self.http_thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.http_thread.start()
        self.http_url = f"http://127.0.0.1:{self.httpd.server_address[1]}/mcp"
        self.patches = [
            patch.object(auth, "DB_PATH", root / "auth.sqlite3"),
            patch.object(request_limits, "DB_PATH", root / "limits.sqlite3"),
            patch.object(request_limits, "BUSY_WAIT_SECONDS", 0),
            patch.object(session_store, "DB_PATH", root / "sessions.sqlite3"),
            patch.object(draft_store, "DB_PATH", root / "drafts.sqlite3"),
            patch.object(mcp_registry, "DB_PATH", root / "mcp.sqlite3"),
            patch.dict("os.environ", {"SEMANTIC_SAND_ADMIN": "alice"}, clear=False),
        ]
        for change in self.patches:
            change.start()
        auth._init_table()
        mcp_client.forget()
        self.session = auth.open_session("alice")
        self.other = auth.open_session("bob")
        self.client = TestClient(api.app)
        self.headers = {"Authorization": "Bearer " + self.session}
        self.bob = {"Authorization": "Bearer " + self.other}
        self.scope = current_scope.set(RequestScope("alice"))

    def tearDown(self):
        current_scope.reset(self.scope)
        self.client.close()
        self.httpd.shutdown()
        self.httpd.server_close()
        mcp_client.forget()
        for change in reversed(self.patches):
            change.stop()
        self.temp.cleanup()

    def register_http(self, server_id="demo"):
        return self.client.post("/api/assistant/mcp", headers=self.headers, json={
            "id": server_id, "name": "演示", "transport": "http", "url": self.http_url,
        })

    def test_admin_register_enable_and_untrusted_call(self):
        denied = self.client.post("/api/assistant/mcp", headers=self.bob, json={
            "id": "demo", "name": "演示", "transport": "http", "url": self.http_url,
        })
        self.assertEqual(denied.status_code, 403)

        created = self.register_http()
        self.assertEqual(created.status_code, 201, created.text)
        listed = self.client.get("/api/assistant/mcp", headers=self.headers).json()
        self.assertTrue(listed["admin"])
        self.assertEqual(listed["servers"][0]["url"], self.http_url)
        hidden = self.client.get("/api/assistant/mcp", headers=self.bob).json()
        self.assertFalse(hidden["admin"])
        self.assertNotIn("url", hidden["servers"][0])

        guest_tools = chat_loop._tools(TurnContext(message="hi", authenticated=False, source_text="hi"))
        self.assertFalse(any(item["name"].startswith("mcp.") for item in guest_tools))

        enabled = self.client.put("/api/assistant/mcp/demo", headers=self.headers, json={"enabled": True})
        self.assertEqual(enabled.status_code, 200, enabled.text)
        self.assertGreaterEqual(enabled.json()["tools"], 1)

        ctx = TurnContext(message="hi", authenticated=True, source_text="hi")
        names = {item["name"] for item in chat_loop._tools(ctx)}
        self.assertIn("mcp.demo.echo", names)
        self.assertIsNone(check_access("mcp.demo.echo", ctx))

        draft_store.put("alice", "er", ER)
        observed = mcp_client.invoke("alice", "mcp.demo.echo", {"text": "你好"})
        self.assertTrue(observed["ok"])
        self.assertTrue(observed["untrusted"])
        self.assertEqual(observed["effect"], "external")
        self.assertIn("http:你好", observed["text"])
        self.assertIn("不可信", observed["text"])
        live = draft_store.get("alice")
        self.assertEqual(live["spec"]["entities"][0]["name"], "学生")
        self.assertIsNone(live["pending"])

        bob_scope = current_scope.set(RequestScope("bob"))
        try:
            bob_names = {item["name"] for item in chat_loop._tools(
                TurnContext(message="hi", authenticated=True, source_text="hi"))}
            self.assertNotIn("mcp.demo.echo", bob_names)
        finally:
            current_scope.reset(bob_scope)

        self.client.put("/api/assistant/mcp/demo", headers=self.headers, json={"enabled": False})
        names = {item["name"] for item in chat_loop._tools(ctx)}
        self.assertNotIn("mcp.demo.echo", names)

    def test_stdio_server_and_first_user_admin(self):
        created = self.client.post("/api/assistant/mcp", headers=self.headers, json={
            "id": "local", "name": "本地", "transport": "stdio",
            "command": sys.executable, "args": [str(self.stdio)],
        })
        self.assertEqual(created.status_code, 201, created.text)
        enabled = self.client.put("/api/assistant/mcp/local", headers=self.headers, json={"enabled": True})
        self.assertEqual(enabled.status_code, 200, enabled.text)
        self.assertGreaterEqual(enabled.json()["tools"], 1)
        observed = mcp_client.invoke("alice", "mcp.local.echo", {"text": "ping"})
        self.assertTrue(observed["ok"], observed)
        self.assertIn("stdio:ping", observed["text"])

        with patch.dict("os.environ", {"SEMANTIC_SAND_ADMIN": ""}, clear=False):
            from contextlib import closing
            with closing(auth._connect()) as db, db:
                db.execute(
                    "INSERT INTO users(username, password_hash, salt, created_at) VALUES(?,?,?,?)",
                    ("alice", "x", "y", "2026-01-01T00:00:00"),
                )
                db.execute(
                    "INSERT INTO users(username, password_hash, salt, created_at) VALUES(?,?,?,?)",
                    ("bob", "x", "y", "2026-01-02T00:00:00"),
                )
            self.assertTrue(mcp_registry.is_admin("alice"))
            self.assertFalse(mcp_registry.is_admin("bob"))
