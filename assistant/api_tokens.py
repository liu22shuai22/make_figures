"""Account API tokens for the MCP server. Login sessions stay separate."""
from __future__ import annotations

from contextlib import closing
from datetime import datetime, timezone
import hashlib
import secrets
import sqlite3
from uuid import uuid4

from app_paths import data_dir

DB_PATH = data_dir() / "assistant-tokens.sqlite3"
PREFIX = "ss_"
KEEP = 5


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _connect():
    db = sqlite3.connect(DB_PATH, timeout=2)
    db.execute("""CREATE TABLE IF NOT EXISTS tokens (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE, created TEXT NOT NULL, last_used TEXT)""")
    db.execute("CREATE INDEX IF NOT EXISTS tokens_owner ON tokens(owner)")
    return db


def looks_like(token: str) -> bool:
    return isinstance(token, str) and token.startswith(PREFIX) and len(token) > 8


def create(owner: str) -> dict:
    token = PREFIX + secrets.token_urlsafe(32)
    token_id = uuid4().hex
    prefix = token[:10]
    now = _now()
    with closing(_connect()) as db, db:
        count = db.execute("SELECT COUNT(*) FROM tokens WHERE owner=?", (owner,)).fetchone()[0]
        if count >= KEEP:
            raise ValueError(f"每个账号最多 {KEEP} 个外部工具令牌")
        db.execute(
            "INSERT INTO tokens(id, owner, prefix, token_hash, created, last_used) VALUES(?,?,?,?,?,?)",
            (token_id, owner, prefix, _hash(token), now, None),
        )
    return {"id": token_id, "token": token, "prefix": prefix, "created": now}


def list_tokens(owner: str) -> list[dict]:
    with closing(_connect()) as db:
        rows = db.execute(
            "SELECT id, prefix, created, last_used FROM tokens WHERE owner=? ORDER BY created DESC",
            (owner,),
        ).fetchall()
    return [{"id": row[0], "prefix": row[1], "created": row[2], "last_used": row[3]} for row in rows]


def revoke(owner: str, token_id: str) -> bool:
    with closing(_connect()) as db, db:
        cur = db.execute("DELETE FROM tokens WHERE id=? AND owner=?", (token_id, owner))
        return cur.rowcount > 0


def username(token: str) -> str | None:
    if not looks_like(token):
        return None
    digest = _hash(token)
    now = _now()
    with closing(_connect()) as db, db:
        row = db.execute("SELECT owner FROM tokens WHERE token_hash=?", (digest,)).fetchone()
        if not row:
            return None
        db.execute("UPDATE tokens SET last_used=? WHERE token_hash=?", (now, digest))
        return row[0]
