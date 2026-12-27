"""Account-scoped assistant jobs. Request drafts stay on the job row, not in the session log."""
from __future__ import annotations

from contextlib import closing
from datetime import datetime, timezone
import json
import sqlite3
from uuid import uuid4

from app_paths import data_dir

DB_PATH = data_dir() / "assistant-jobs.sqlite3"
STATUSES = frozenset({"queued", "running", "done", "error", "stopped", "interrupted"})
KEEP = 100


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _connect():
    db = sqlite3.connect(DB_PATH, timeout=2)
    db.execute("""CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, session_id TEXT,
        kind TEXT NOT NULL, status TEXT NOT NULL,
        created TEXT NOT NULL, updated TEXT NOT NULL,
        progress_json TEXT NOT NULL, result_json TEXT, request_json TEXT NOT NULL)""")
    db.execute("CREATE INDEX IF NOT EXISTS jobs_owner_updated ON jobs(owner, updated)")
    return db


def _row(row):
    if not row:
        return None
    return {
        "id": row[0], "owner": row[1], "session_id": row[2], "kind": row[3], "status": row[4],
        "created": row[5], "updated": row[6],
        "progress": json.loads(row[7] or "{}"),
        "result": json.loads(row[8]) if row[8] else None,
        "request": json.loads(row[9] or "{}"),
    }


def create(owner: str, *, session_id: str | None, kind: str, request: dict) -> dict:
    job_id = uuid4().hex
    now = _now()
    with closing(_connect()) as db, db:
        stale = [row[0] for row in db.execute(
            "SELECT id FROM jobs WHERE owner=? ORDER BY updated DESC LIMIT -1 OFFSET ?",
            (owner, KEEP))]
        for job_id_old in stale:
            db.execute("DELETE FROM jobs WHERE id=? AND owner=?", (job_id_old, owner))
        db.execute(
            """INSERT INTO jobs(id, owner, session_id, kind, status, created, updated, progress_json, result_json, request_json)
               VALUES(?,?,?,?,?,?,?,?,?,?)""",
            (job_id, owner, session_id, kind, "queued", now, now, "{}", None, json.dumps(request, ensure_ascii=False)),
        )
    return get(owner, job_id)


def get(owner: str, job_id: str) -> dict | None:
    with closing(_connect()) as db:
        row = db.execute(
            """SELECT id, owner, session_id, kind, status, created, updated, progress_json, result_json, request_json
               FROM jobs WHERE id=? AND owner=?""",
            (job_id, owner),
        ).fetchone()
    return _row(row)


def list_jobs(owner: str) -> list[dict]:
    with closing(_connect()) as db:
        rows = db.execute(
            """SELECT id, owner, session_id, kind, status, created, updated, progress_json, result_json, request_json
               FROM jobs WHERE owner=? ORDER BY updated DESC LIMIT ?""",
            (owner, KEEP),
        ).fetchall()
    return [_row(row) for row in rows]


def update(owner: str, job_id: str, *, status: str | None = None, progress: dict | None = None,
           result: dict | None = None) -> dict | None:
    if status is not None and status not in STATUSES:
        raise ValueError(status)
    current = get(owner, job_id)
    if current is None:
        return None
    now = _now()
    with closing(_connect()) as db, db:
        db.execute(
            """UPDATE jobs SET status=?, updated=?, progress_json=?, result_json=?
               WHERE id=? AND owner=?""",
            (
                status or current["status"],
                now,
                json.dumps(progress if progress is not None else current["progress"], ensure_ascii=False),
                json.dumps(result, ensure_ascii=False) if result is not None else (
                    json.dumps(current["result"], ensure_ascii=False) if current["result"] is not None else None
                ),
                job_id,
                owner,
            ),
        )
    return get(owner, job_id)


def mark_interrupted() -> int:
    now = _now()
    with closing(_connect()) as db, db:
        changed = db.execute(
            "UPDATE jobs SET status='interrupted', updated=? WHERE status IN ('queued', 'running')",
            (now,),
        ).rowcount
    return changed


def active_count(owner: str) -> int:
    with closing(_connect()) as db:
        return db.execute(
            "SELECT COUNT(*) FROM jobs WHERE owner=? AND status IN ('queued', 'running')",
            (owner,),
        ).fetchone()[0]
