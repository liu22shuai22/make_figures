"""Append-only assistant session log. Login accounts only; drafts stay out of the log."""
from __future__ import annotations

from contextlib import closing
from datetime import datetime, timedelta, timezone
import json
import sqlite3
from uuid import uuid4

from app_paths import data_dir

from .limits import ASSISTANT_EXECUTION_RECORDS_MAX

DB_PATH = data_dir() / "assistant-sessions.sqlite3"
KEEP_DAYS = 30
KEEP_SESSIONS = 200
EVENT_TYPES = frozenset({
    "user_message", "context_snapshot", "model_request", "reasoning", "model_output",
    "tool_call", "tool_result", "plan", "changeset_proposed", "changeset_confirmed",
    "changeset_rejected", "applied", "undo", "stopped", "summary",
})
MARK_TYPES = frozenset({
    "changeset_confirmed", "changeset_rejected", "applied", "undo", "stopped",
})


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _connect():
    db = sqlite3.connect(DB_PATH, timeout=2)
    db.execute("""CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL,
        created TEXT NOT NULL, updated TEXT NOT NULL,
        parent_id TEXT, fork_seq INTEGER, kind TEXT NOT NULL, surface TEXT NOT NULL)""")
    db.execute("CREATE INDEX IF NOT EXISTS sessions_owner_updated ON sessions(owner, updated)")
    db.execute("""CREATE TABLE IF NOT EXISTS events (
        session_id TEXT NOT NULL, seq INTEGER NOT NULL, ts TEXT NOT NULL,
        type TEXT NOT NULL, payload_json TEXT NOT NULL,
        PRIMARY KEY (session_id, seq))""")
    db.execute("""CREATE TABLE IF NOT EXISTS settings (
        owner TEXT PRIMARY KEY, save INTEGER NOT NULL)""")
    return db


def _session_row(row):
    if not row:
        return None
    return {
        "id": row[0], "title": row[1], "created": row[2], "updated": row[3],
        "parent_id": row[4], "fork_seq": row[5], "kind": row[6], "surface": row[7],
    }


def save_enabled(owner: str) -> bool:
    with closing(_connect()) as db:
        row = db.execute("SELECT save FROM settings WHERE owner=?", (owner,)).fetchone()
    return True if row is None else bool(row[0])


def set_save(owner: str, save: bool) -> dict:
    with closing(_connect()) as db, db:
        db.execute("INSERT INTO settings(owner, save) VALUES(?, ?) ON CONFLICT(owner) DO UPDATE SET save=excluded.save",
                   (owner, 1 if save else 0))
    return {"save": bool(save)}


def _expire(db, owner: str) -> None:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)).isoformat(timespec="seconds")
    stale = [row[0] for row in db.execute(
        "SELECT id FROM sessions WHERE owner=? AND updated<?", (owner, cutoff))]
    extra = [row[0] for row in db.execute(
        "SELECT id FROM sessions WHERE owner=? ORDER BY updated DESC LIMIT -1 OFFSET ?",
        (owner, KEEP_SESSIONS))]
    for session_id in {*stale, *extra}:
        db.execute("DELETE FROM events WHERE session_id=?", (session_id,))
        db.execute("DELETE FROM sessions WHERE id=? AND owner=?", (session_id, owner))


def create(owner: str, *, title: str, kind: str, surface: str, parent_id: str | None = None,
           fork_seq: int | None = None) -> dict:
    session_id = uuid4().hex
    now = _now()
    title = (title or "新对话").strip()[:80] or "新对话"
    with closing(_connect()) as db, db:
        _expire(db, owner)
        db.execute(
            """INSERT INTO sessions(id, owner, title, created, updated, parent_id, fork_seq, kind, surface)
               VALUES(?,?,?,?,?,?,?,?,?)""",
            (session_id, owner, title, now, now, parent_id, fork_seq, kind or "er", surface or "welcome"),
        )
    return get(owner, session_id)


def get(owner: str, session_id: str) -> dict | None:
    with closing(_connect()) as db:
        row = db.execute(
            """SELECT id, title, created, updated, parent_id, fork_seq, kind, surface
               FROM sessions WHERE id=? AND owner=?""",
            (session_id, owner),
        ).fetchone()
    return _session_row(row)


def list_sessions(owner: str) -> list[dict]:
    with closing(_connect()) as db, db:
        _expire(db, owner)
        rows = db.execute(
            """SELECT id, title, created, updated, parent_id, fork_seq, kind, surface
               FROM sessions WHERE owner=? ORDER BY updated DESC LIMIT ?""",
            (owner, KEEP_SESSIONS),
        ).fetchall()
    return [_session_row(row) for row in rows]


def delete(owner: str, session_id: str) -> bool:
    with closing(_connect()) as db, db:
        found = db.execute("SELECT 1 FROM sessions WHERE id=? AND owner=?", (session_id, owner)).fetchone()
        if not found:
            return False
        db.execute("DELETE FROM events WHERE session_id=?", (session_id,))
        db.execute("DELETE FROM sessions WHERE id=? AND owner=?", (session_id, owner))
    return True


def clear(owner: str) -> int:
    with closing(_connect()) as db, db:
        ids = [row[0] for row in db.execute("SELECT id FROM sessions WHERE owner=?", (owner,))]
        for session_id in ids:
            db.execute("DELETE FROM events WHERE session_id=?", (session_id,))
        db.execute("DELETE FROM sessions WHERE owner=?", (owner,))
    return len(ids)


def append(owner: str, session_id: str, events: list[tuple[str, dict]]) -> list[dict]:
    if not events:
        return []
    written = []
    now = _now()
    with closing(_connect()) as db, db:
        session = db.execute("SELECT title FROM sessions WHERE id=? AND owner=?", (session_id, owner)).fetchone()
        if not session:
            raise KeyError(session_id)
        seq = db.execute("SELECT COALESCE(MAX(seq), 0) FROM events WHERE session_id=?", (session_id,)).fetchone()[0]
        title = session[0]
        for kind, payload in events:
            if kind not in EVENT_TYPES:
                raise ValueError(kind)
            seq += 1
            body = payload if isinstance(payload, dict) else {}
            db.execute(
                "INSERT INTO events(session_id, seq, ts, type, payload_json) VALUES(?,?,?,?,?)",
                (session_id, seq, now, kind, json.dumps(body, ensure_ascii=False)),
            )
            written.append({"seq": seq, "ts": now, "type": kind, "payload": body})
            if kind == "user_message" and title in {"", "新对话"}:
                text = str(body.get("text") or "").strip()
                if text:
                    title = text[:80]
        db.execute("UPDATE sessions SET updated=?, title=? WHERE id=? AND owner=?", (now, title, session_id, owner))
    return written


def events(owner: str, session_id: str) -> list[dict] | None:
    if get(owner, session_id) is None:
        return None
    with closing(_connect()) as db:
        rows = db.execute(
            "SELECT seq, ts, type, payload_json FROM events WHERE session_id=? ORDER BY seq",
            (session_id,),
        ).fetchall()
    return [{"seq": seq, "ts": ts, "type": kind, "payload": json.loads(payload)} for seq, ts, kind, payload in rows]


def fork(owner: str, session_id: str, seq: int) -> dict | None:
    source = get(owner, session_id)
    log = events(owner, session_id)
    if source is None or log is None:
        return None
    if seq < 0:
        raise ValueError("seq")
    kept = [item for item in log if item["seq"] <= seq]
    child = create(owner, title=source["title"], kind=source["kind"], surface=source["surface"],
                   parent_id=session_id, fork_seq=seq)
    if kept:
        append(owner, child["id"], [(item["type"], item["payload"]) for item in kept])
    return get(owner, child["id"])


def recent_turns(owner: str, limit: int = ASSISTANT_EXECUTION_RECORDS_MAX) -> list[dict]:
    """Rebuild the execution-record list from logged turn steps."""
    turns = []
    for session in list_sessions(owner):
        log = events(owner, session["id"]) or []
        pending_steps = None
        created = session["updated"]
        for item in log:
            if item["type"] == "user_message":
                pending_steps = []
                created = item["ts"]
            elif item["type"] == "model_output" and item["payload"].get("visible") and pending_steps is not None:
                steps = item["payload"].get("steps")
                if isinstance(steps, list):
                    pending_steps = steps
                turns.append({"id": f"{session['id']}:{item['seq']}", "created": created, "steps": pending_steps})
                pending_steps = None
        if len(turns) >= limit:
            break
    turns.sort(key=lambda item: item["created"], reverse=True)
    return turns[:limit]
