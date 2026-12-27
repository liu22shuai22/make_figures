import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

import api
import auth
import request_limits
from assistant import api_tokens, draft_store, session_store

ER = {
    "title": "选课",
    "entities": [
        {"name": "学生", "attrs": ["*学号", "姓名"]},
        {"name": "课程", "attrs": ["*课号", "课名"]},
    ],
    "relations": [{"name": "选修", "entities": ["学生", "课程"], "card": ["m", "n"], "attrs": ["成绩"]}],
}


class McpServerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.patches = [
            patch.object(auth, "DB_PATH", root / "auth.sqlite3"),
            patch.object(request_limits, "DB_PATH", root / "limits.sqlite3"),
            patch.object(request_limits, "BUSY_WAIT_SECONDS", 0),
            patch.object(session_store, "DB_PATH", root / "sessions.sqlite3"),
            patch.object(api_tokens, "DB_PATH", root / "tokens.sqlite3"),
            patch.object(draft_store, "DB_PATH", root / "drafts.sqlite3"),
        ]
        for change in self.patches:
            change.start()
        auth._init_table()
        self.session = auth.open_session("alice")
        self.other = auth.open_session("bob")
        self.client = TestClient(api.app)
        self.headers = {"Authorization": "Bearer " + self.session}

    def tearDown(self):
        self.client.close()
        for change in reversed(self.patches):
            change.stop()
        self.temp.cleanup()

    def rpc(self, token, method, params=None, msg_id=1):
        body = {"jsonrpc": "2.0", "id": msg_id, "method": method}
        if params is not None:
            body["params"] = params
        return self.client.post("/mcp", headers={"Authorization": "Bearer " + token}, json=body)

    def test_token_draft_and_mcp_propose_need_web_confirm(self):
        created = self.client.post("/api/assistant/tokens", headers=self.headers)
        self.assertEqual(created.status_code, 201, created.text)
        api_token = created.json()["token"]
        self.assertTrue(api_token.startswith("ss_"))
        listed = self.client.get("/api/assistant/tokens", headers=self.headers).json()["tokens"]
        self.assertEqual(listed[0]["prefix"], api_token[:10])
        self.assertNotIn("token", listed[0])

        uploaded = self.client.put("/api/assistant/draft", headers=self.headers,
                                   json={"diagram_kind": "er", "spec": ER})
        self.assertEqual(uploaded.status_code, 200, uploaded.text)
        hidden = self.client.get("/api/assistant/draft", headers={"Authorization": "Bearer " + self.other})
        self.assertIsNone(hidden.json()["spec"])

        denied = self.rpc(self.session, "initialize")
        self.assertEqual(denied.status_code, 401)
        init = self.rpc(api_token, "initialize")
        self.assertEqual(init.status_code, 200, init.text)
        self.assertEqual(init.json()["result"]["serverInfo"]["name"], "semantic-sand")

        listed_tools = self.rpc(api_token, "tools/list").json()["result"]["tools"]
        names = {item["name"] for item in listed_tools}
        self.assertIn("draft.inspect", names)
        self.assertIn("er.rename_entity", names)
        self.assertNotIn("flow.add_node", names)

        seen = self.rpc(api_token, "tools/call", {"name": "draft.inspect", "arguments": {}})
        self.assertFalse(seen.json()["result"]["isError"])
        self.assertIn("学生", seen.json()["result"]["content"][0]["text"])

        proposed = self.rpc(api_token, "tools/call", {
            "name": "er.rename_entity",
            "arguments": {"entity": "学生", "name": "学员"},
        })
        self.assertFalse(proposed.json()["result"]["isError"], proposed.text)
        live = self.client.get("/api/assistant/draft", headers=self.headers).json()
        self.assertEqual(live["spec"]["entities"][0]["name"], "学生")
        pending = self.client.get("/api/assistant/draft/pending", headers=self.headers).json()["changeset"]
        self.assertEqual(pending["type"], "changeset")
        self.assertEqual(pending["ops"][0]["op"], "rename_entity")
        self.assertEqual(pending["spec"]["entities"][0]["name"], "学员")

        self.client.post("/api/assistant/draft/pending/clear", headers=self.headers)
        self.assertIsNone(self.client.get("/api/assistant/draft/pending", headers=self.headers).json()["changeset"])

        bob = self.client.post("/api/assistant/tokens", headers={"Authorization": "Bearer " + self.other}).json()["token"]
        stolen = self.rpc(bob, "tools/call", {"name": "draft.inspect", "arguments": {}})
        self.assertTrue(stolen.json()["result"]["isError"])

    def test_session_token_cannot_create_without_login(self):
        self.assertEqual(self.client.post("/api/assistant/tokens").status_code, 401)
        self.assertEqual(self.client.put("/api/assistant/draft", json={"diagram_kind": "er", "spec": ER}).status_code, 401)
