"""Admin-registered MCP servers and per-account enable flags."""
from __future__ import annotations

from contextlib import closing
from datetime import datetime, timezone
import json
import os
import re
import sqlite3
from urllib.parse import urlparse

from app_paths import data_dir

from .limits import MCP_REGISTRY_FIELD_TEXT_MAX, MCP_REGISTRY_NAME_MAX

DB_PATH = data_dir() / "assistant-mcp.sqlite3"
KEEP = 20
_ID = re.compile(r"^[a-z][a-z0-9_-]{0,31}$")
_TRANSPORTS = frozenset({"http", "stdio"})


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _connect():
    db = sqlite3.connect(DB_PATH, timeout=2)
    db.execute("""CREATE TABLE IF NOT EXISTS servers (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, transport TEXT NOT NULL,
        url TEXT, command TEXT, args_json TEXT, headers_json TEXT,
        created TEXT NOT NULL, updated TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS enabled (
        owner TEXT NOT NULL, server_id TEXT NOT NULL, enabled INTEGER NOT NULL,
        PRIMARY KEY (owner, server_id))""")
    return db


def _first_user() -> str | None:
    import auth
    with closing(auth._connect()) as db:
        row = db.execute(
            "SELECT username FROM users ORDER BY created_at ASC, username ASC LIMIT 1"
        ).fetchone()
    return None if row is None else row["username"]


def is_admin(username: str) -> bool:
    if not username:
        return False
    raw = os.environ.get("SEMANTIC_SAND_ADMIN", "").strip()
    if raw:
        return username in {item.strip() for item in raw.split(",") if item.strip()}
    return username == _first_user()


def valid_id(server_id: str) -> bool:
    return bool(_ID.fullmatch(server_id or ""))


def _headers(raw) -> dict[str, str]:
    if raw in (None, "", {}):
        return {}
    if not isinstance(raw, dict):
        raise ValueError("请求头格式无效")
    out = {}
    for key, value in raw.items():
        name = str(key).strip()
        text = str(value).strip()
        if not name or not text:
            continue
        if len(name) > MCP_REGISTRY_NAME_MAX or len(text) > MCP_REGISTRY_FIELD_TEXT_MAX or "\n" in name or "\n" in text:
            raise ValueError("请求头过长")
        out[name] = text
        if len(out) > 8:
            raise ValueError("请求头太多")
    return out


def _args(raw) -> list[str]:
    if raw in (None, ""):
        return []
    if isinstance(raw, str):
        raw = [part for part in raw.split() if part]
    if not isinstance(raw, list) or any(not isinstance(item, str) for item in raw):
        raise ValueError("启动参数无效")
    if len(raw) > 24 or any(len(item) > 200 or "\n" in item for item in raw):
        raise ValueError("启动参数过长")
    return list(raw)


def _http_url(url: str) -> str:
    text = (url or "").strip()
    parsed = urlparse(text)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("HTTP 地址无效")
    if parsed.username or parsed.password:
        raise ValueError("地址里不要带账号密码")
    if len(text) > MCP_REGISTRY_FIELD_TEXT_MAX:
        raise ValueError("HTTP 地址过长")
    return text


def _stdio_command(command: str) -> str:
    text = (command or "").strip()
    if not text or len(text) > 260 or any(ch in text for ch in "\n\r"):
        raise ValueError("启动命令无效")
    return text


def _row(row) -> dict:
    return {
        "id": row[0],
        "name": row[1],
        "transport": row[2],
        "url": row[3] or "",
        "command": row[4] or "",
        "args": json.loads(row[5] or "[]"),
        "headers": json.loads(row[6] or "{}"),
        "created": row[7],
        "updated": row[8],
    }


def get(server_id: str) -> dict | None:
    with closing(_connect()) as db:
        row = db.execute(
            "SELECT id, name, transport, url, command, args_json, headers_json, created, updated "
            "FROM servers WHERE id=?",
            (server_id,),
        ).fetchone()
    return None if row is None else _row(row)


def list_servers() -> list[dict]:
    with closing(_connect()) as db:
        rows = db.execute(
            "SELECT id, name, transport, url, command, args_json, headers_json, created, updated "
            "FROM servers ORDER BY created ASC, id ASC"
        ).fetchall()
    return [_row(row) for row in rows]


def enabled_ids(owner: str) -> set[str]:
    with closing(_connect()) as db:
        rows = db.execute(
            "SELECT server_id FROM enabled WHERE owner=? AND enabled=1", (owner,)
        ).fetchall()
    known = {item["id"] for item in list_servers()}
    return {row[0] for row in rows if row[0] in known}


def is_enabled(owner: str, server_id: str) -> bool:
    return server_id in enabled_ids(owner)


def public_view(server: dict, *, admin: bool, enabled: bool) -> dict:
    item = {
        "id": server["id"],
        "name": server["name"],
        "transport": server["transport"],
        "enabled": enabled,
    }
    if admin:
        item["url"] = server["url"]
        item["command"] = server["command"]
        item["args"] = list(server["args"])
        item["has_headers"] = bool(server["headers"])
    return item


def register(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("登记内容无效")
    server_id = str(payload.get("id") or "").strip()
    name = str(payload.get("name") or server_id).strip()
    transport = str(payload.get("transport") or "").strip()
    if not valid_id(server_id):
        raise ValueError("服务器编号只能用小写字母开头，后接字母、数字、下划线或短横线")
    if not name or len(name) > 40:
        raise ValueError("名称无效")
    if transport not in _TRANSPORTS:
        raise ValueError("只支持 HTTP 或本地命令")
    url = command = ""
    args: list[str] = []
    headers: dict[str, str] = {}
    if transport == "http":
        url = _http_url(str(payload.get("url") or ""))
        headers = _headers(payload.get("headers"))
    else:
        command = _stdio_command(str(payload.get("command") or ""))
        args = _args(payload.get("args"))
    now = _now()
    with closing(_connect()) as db, db:
        exists = db.execute("SELECT 1 FROM servers WHERE id=?", (server_id,)).fetchone()
        if exists is None:
            count = db.execute("SELECT COUNT(*) FROM servers").fetchone()[0]
            if count >= KEEP:
                raise ValueError(f"最多登记 {KEEP} 个外部工具服务器")
            db.execute(
                "INSERT INTO servers(id, name, transport, url, command, args_json, headers_json, created, updated) "
                "VALUES(?,?,?,?,?,?,?,?,?)",
                (server_id, name, transport, url, command, json.dumps(args, ensure_ascii=False),
                 json.dumps(headers, ensure_ascii=False), now, now),
            )
        else:
            db.execute(
                "UPDATE servers SET name=?, transport=?, url=?, command=?, args_json=?, headers_json=?, updated=? "
                "WHERE id=?",
                (name, transport, url, command, json.dumps(args, ensure_ascii=False),
                 json.dumps(headers, ensure_ascii=False), now, server_id),
            )
    from . import mcp_client
    mcp_client.forget(server_id)
    return get(server_id)


def remove(server_id: str) -> bool:
    with closing(_connect()) as db, db:
        gone = db.execute("DELETE FROM servers WHERE id=?", (server_id,)).rowcount
        db.execute("DELETE FROM enabled WHERE server_id=?", (server_id,))
    if gone:
        from . import mcp_client
        mcp_client.forget(server_id)
    return bool(gone)


def set_enabled(owner: str, server_id: str, enabled: bool) -> dict:
    server = get(server_id)
    if server is None:
        raise KeyError(server_id)
    with closing(_connect()) as db, db:
        db.execute(
            "INSERT INTO enabled(owner, server_id, enabled) VALUES(?,?,?) "
            "ON CONFLICT(owner, server_id) DO UPDATE SET enabled=excluded.enabled",
            (owner, server_id, 1 if enabled else 0),
        )
    from . import mcp_client
    mcp_client.forget(server_id)
    return server
