"""Per-account scheduled assistant jobs (review skills on cloud draft)."""
from __future__ import annotations

from contextlib import closing
from datetime import datetime, timedelta, timezone
import json
import sqlite3
from uuid import uuid4

from app_paths import data_dir

DB_PATH = data_dir() / "assistant-schedules.sqlite3"
REPEATS = frozenset({"daily", "weekly"})
LIMIT = 5


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def _connect():
    db = sqlite3.connect(DB_PATH, timeout=2)
    db.execute("""CREATE TABLE IF NOT EXISTS schedules (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL,
        skill_id TEXT NOT NULL, repeat TEXT NOT NULL,
        hour INTEGER NOT NULL, minute INTEGER NOT NULL, tz_offset INTEGER NOT NULL,
        enabled INTEGER NOT NULL, next_run TEXT NOT NULL, last_run TEXT,
        last_status TEXT, last_error TEXT, last_job_id TEXT,
        providers_json TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL)""")
    db.execute("CREATE INDEX IF NOT EXISTS schedules_due ON schedules(enabled, next_run)")
    return db


def _row(row):
    if not row:
        return None
    return {
        "id": row[0],
        "owner": row[1],
        "title": row[2],
        "skill_id": row[3],
        "repeat": row[4],
        "hour": row[5],
        "minute": row[6],
        "tz_offset": row[7],
        "enabled": bool(row[8]),
        "next_run": row[9],
        "last_run": row[10],
        "last_status": row[11],
        "last_error": row[12],
        "last_job_id": row[13],
        "providers_json": row[14],
        "created": row[15],
        "updated": row[16],
    }


def _user_tz(offset_min: int):
    # Same sign as JavaScript Date.getTimezoneOffset(): UTC - local.
    return timezone(timedelta(minutes=-int(offset_min)))


def first_run(hour: int, minute: int, tz_offset: int, *, after: datetime | None = None) -> datetime:
    """Next local wall-clock slot at or after `after` (default: now)."""
    base = after or _now()
    if base.tzinfo is None:
        base = base.replace(tzinfo=timezone.utc)
    local_now = base.astimezone(_user_tz(tz_offset))
    target = local_now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if target <= local_now:
        target += timedelta(days=1)
    return target.astimezone(timezone.utc)


def advance_run(repeat: str, previous_due_iso: str) -> datetime:
    """Schedule row already stores the instant that was due; step from there."""
    if repeat not in REPEATS:
        raise ValueError("repeat")
    due = datetime.fromisoformat(previous_due_iso)
    if due.tzinfo is None:
        due = due.replace(tzinfo=timezone.utc)
    step = timedelta(days=1 if repeat == "daily" else 7)
    return due.astimezone(timezone.utc) + step


def public(item: dict) -> dict:
    return {
        "id": item["id"],
        "title": item["title"],
        "skill_id": item["skill_id"],
        "repeat": item["repeat"],
        "hour": item["hour"],
        "minute": item["minute"],
        "tz_offset": item["tz_offset"],
        "enabled": item["enabled"],
        "next_run": item["next_run"],
        "last_run": item["last_run"],
        "last_status": item["last_status"],
        "last_error": item["last_error"],
        "last_job_id": item["last_job_id"],
    }


def list_schedules(owner: str) -> list[dict]:
    with closing(_connect()) as db:
        rows = db.execute(
            """SELECT id, owner, title, skill_id, repeat, hour, minute, tz_offset, enabled, next_run,
                      last_run, last_status, last_error, last_job_id, providers_json, created, updated
               FROM schedules WHERE owner=? ORDER BY created""",
            (owner,),
        ).fetchall()
    return [_row(row) for row in rows]


def get(owner: str, schedule_id: str) -> dict | None:
    with closing(_connect()) as db:
        row = db.execute(
            """SELECT id, owner, title, skill_id, repeat, hour, minute, tz_offset, enabled, next_run,
                      last_run, last_status, last_error, last_job_id, providers_json, created, updated
               FROM schedules WHERE id=? AND owner=?""",
            (schedule_id, owner),
        ).fetchone()
    return _row(row)


def create(owner: str, *, title: str, skill_id: str, repeat: str, hour: int, minute: int, tz_offset: int,
           enabled: bool, providers: dict) -> dict:
    if repeat not in REPEATS:
        raise ValueError("周期无效")
    with closing(_connect()) as db:
        count = db.execute("SELECT COUNT(*) FROM schedules WHERE owner=?", (owner,)).fetchone()[0]
        if count >= LIMIT:
            raise ValueError(f"每个账号最多 {LIMIT} 个定时任务")
    schedule_id = uuid4().hex
    now = _iso(_now())
    next_run = _iso(first_run(hour, minute, tz_offset))
    payload = json.dumps(providers or {"active_id": None, "providers": []}, ensure_ascii=False)
    with closing(_connect()) as db, db:
        db.execute(
            """INSERT INTO schedules(
                   id, owner, title, skill_id, repeat, hour, minute, tz_offset, enabled, next_run,
                   last_run, last_status, last_error, last_job_id, providers_json, created, updated)
               VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (schedule_id, owner, title[:80], skill_id[:64], repeat, hour, minute, tz_offset,
             int(enabled), next_run, None, None, None, None, payload, now, now),
        )
    return get(owner, schedule_id)


def update(owner: str, schedule_id: str, *, title: str | None = None, repeat: str | None = None,
           hour: int | None = None, minute: int | None = None, tz_offset: int | None = None,
           enabled: bool | None = None, providers: dict | None = None, skill_id: str | None = None) -> dict | None:
    current = get(owner, schedule_id)
    if current is None:
        return None
    title = title if title is not None else current["title"]
    repeat = repeat if repeat is not None else current["repeat"]
    hour = hour if hour is not None else current["hour"]
    minute = minute if minute is not None else current["minute"]
    tz_offset = tz_offset if tz_offset is not None else current["tz_offset"]
    enabled = enabled if enabled is not None else current["enabled"]
    skill_id = skill_id if skill_id is not None else current["skill_id"]
    if repeat not in REPEATS:
        raise ValueError("周期无效")
    providers_json = current["providers_json"]
    if providers is not None:
        providers_json = json.dumps(providers, ensure_ascii=False)
    timing_changed = any(value is not None for value in (repeat, hour, minute, tz_offset))
    next_run = current["next_run"]
    if timing_changed or (not current["enabled"] and enabled):
        next_run = _iso(first_run(hour, minute, tz_offset))
    now = _iso(_now())
    with closing(_connect()) as db, db:
        db.execute(
            """UPDATE schedules SET title=?, skill_id=?, repeat=?, hour=?, minute=?, tz_offset=?, enabled=?,
                      next_run=?, providers_json=?, updated=? WHERE id=? AND owner=?""",
            (title[:80], skill_id[:64], repeat, hour, minute, tz_offset, int(enabled),
             next_run, providers_json, now, schedule_id, owner),
        )
    return get(owner, schedule_id)


def delete(owner: str, schedule_id: str) -> bool:
    with closing(_connect()) as db, db:
        cur = db.execute("DELETE FROM schedules WHERE id=? AND owner=?", (schedule_id, owner))
    return cur.rowcount > 0


def claim_due(now: datetime | None = None) -> dict | None:
    """Atomically pick one due schedule and push its next run forward."""
    now = now or _now()
    now_iso = _iso(now)
    with closing(_connect()) as db, db:
        row = db.execute(
            """SELECT id, owner, title, skill_id, repeat, hour, minute, tz_offset, enabled, next_run,
                      last_run, last_status, last_error, last_job_id, providers_json, created, updated
               FROM schedules WHERE enabled=1 AND next_run<=? ORDER BY next_run LIMIT 1""",
            (now_iso,),
        ).fetchone()
        if not row:
            return None
        item = _row(row)
        due = item["next_run"]
        next_run = _iso(advance_run(item["repeat"], due))
        updated = db.execute(
            "UPDATE schedules SET next_run=? WHERE id=? AND next_run=?",
            (next_run, item["id"], due),
        ).rowcount
        if updated != 1:
            return None
        item["next_run"] = next_run
        return item


def record_run(schedule_id: str, *, status: str, error: str | None = None, job_id: str | None = None) -> None:
    now = _iso(_now())
    with closing(_connect()) as db, db:
        db.execute(
            """UPDATE schedules SET last_run=?, last_status=?, last_error=?, last_job_id=?, updated=?
               WHERE id=?""",
            (now, status[:32], (error or "")[:240] or None, job_id, now, schedule_id),
        )