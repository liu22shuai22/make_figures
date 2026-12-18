"""Optional welcome-page discovery survey aggregates (off unless SEMANTIC_SAND_DISCOVERY_COLLECT=1)."""
from __future__ import annotations

import os
import re
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from app_paths import data_dir

DB_PATH = data_dir() / "discovery-survey.sqlite3"

CHANNELS = frozenset(
    {
        "bilibili",
        "douyin",
        "xiaohongshu",
        "wechat",
        "youtube",
        "x",
        "github",
        "ai",
        "search",
        "other",
    }
)

_CLIENT_ID = re.compile(r"^[a-zA-Z0-9_-]{8,64}$")


def collection_enabled() -> bool:
    return os.getenv("SEMANTIC_SAND_DISCOVERY_COLLECT", "0").strip().lower() in {"1", "true", "yes", "on"}


def _ensure_schema(db: sqlite3.Connection) -> None:
    db.execute(
        """
        CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at TEXT NOT NULL,
            channel TEXT,
            dismissed INTEGER NOT NULL,
            locale TEXT NOT NULL,
            username TEXT,
            client_id TEXT
        )
        """
    )
    db.execute("CREATE INDEX IF NOT EXISTS idx_discovery_created ON events(created_at)")


def record_event(
    *,
    channel: str | None,
    dismissed: bool,
    locale: str,
    username: str | None,
    client_id: str | None,
) -> None:
    if not collection_enabled():
        return
    if dismissed:
        channel = None
    elif not channel or channel not in CHANNELS:
        raise ValueError("invalid channel")
    if locale not in {"zh", "en"}:
        locale = "zh"
    if client_id and not _CLIENT_ID.fullmatch(client_id):
        client_id = None
    if username and len(username) > 64:
        username = username[:64]
    created = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    with closing(sqlite3.connect(DB_PATH, timeout=2)) as db, db:
        _ensure_schema(db)
        db.execute(
            "INSERT INTO events (created_at, channel, dismissed, locale, username, client_id) VALUES (?,?,?,?,?,?)",
            (created, channel, int(dismissed), locale, username, client_id),
        )


def read_totals() -> dict[str, int]:
    """Grouped channel counts for operator scripts; empty when collection disabled."""
    if not collection_enabled():
        return {}
    with closing(sqlite3.connect(DB_PATH, timeout=2)) as db, db:
        _ensure_schema(db)
        rows = db.execute(
            """
            SELECT
              CASE WHEN dismissed THEN '__dismissed__' ELSE COALESCE(channel, '__unknown__') END AS bucket,
              COUNT(*) AS n
            FROM events
            GROUP BY bucket
            """
        ).fetchall()
    return {row[0]: int(row[1]) for row in rows}