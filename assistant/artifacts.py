"""Account-scoped Skill Agent output artifacts (docx/pptx/images from sandbox out/)."""
from __future__ import annotations

import re
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

DB_PATH = Path(__file__).resolve().parents[1] / 'assistant-artifacts.sqlite3'
BLOB_ROOT = Path(__file__).resolve().parents[1] / 'assistant-artifact-blobs'
MAX_ARTIFACTS = 40
MAX_BYTES = 2_000_000
_ID_RE = re.compile(r'^[a-z0-9]{8,32}$')
_SAFE_NAME = re.compile(r'[^A-Za-z0-9._\u4e00-\u9fff-]+')


def _connect():
    db = sqlite3.connect(DB_PATH, timeout=2)
    db.execute(
        """CREATE TABLE IF NOT EXISTS artifacts (
            id TEXT NOT NULL,
            owner TEXT NOT NULL,
            skill_id TEXT NOT NULL,
            filename TEXT NOT NULL,
            media_type TEXT NOT NULL,
            bytes INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY (owner, id)
        )"""
    )
    db.execute('CREATE INDEX IF NOT EXISTS artifacts_owner_created ON artifacts(owner, created_at)')
    return db


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def _blob_path(owner: str, artifact_id: str) -> Path:
    return BLOB_ROOT / owner / artifact_id


def _media_type(filename: str) -> str:
    lower = filename.lower()
    if lower.endswith('.docx'):
        return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    if lower.endswith('.pptx'):
        return 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    if lower.endswith('.png'):
        return 'image/png'
    if lower.endswith('.svg'):
        return 'image/svg+xml'
    if lower.endswith('.pdf'):
        return 'application/pdf'
    if lower.endswith('.csv'):
        return 'text/csv'
    if lower.endswith('.json'):
        return 'application/json'
    if lower.endswith('.md'):
        return 'text/markdown; charset=utf-8'
    return 'application/octet-stream'


def _clean_name(name: str) -> str:
    text = _SAFE_NAME.sub('_', (name or 'artifact').strip())[:120] or 'artifact'
    return text


def list_artifacts(owner: str) -> list[dict[str, Any]]:
    with closing(_connect()) as db:
        rows = db.execute(
            'SELECT id, skill_id, filename, media_type, bytes, created_at FROM artifacts WHERE owner=? ORDER BY created_at DESC',
            (owner,),
        ).fetchall()
    return [
        {
            'id': row[0],
            'skill_id': row[1],
            'filename': row[2],
            'media_type': row[3],
            'bytes': row[4],
            'created_at': row[5],
            'download_url': f'/api/assistant/artifacts/{row[0]}',
        }
        for row in rows
    ]


def save_artifact(
    owner: str,
    *,
    skill_id: str,
    filename: str,
    content: bytes,
) -> dict[str, Any]:
    if not isinstance(content, (bytes, bytearray)):
        raise ValueError('产物内容无效')
    data = bytes(content)
    if not data:
        raise ValueError('产物为空')
    if len(data) > MAX_BYTES:
        raise ValueError(f'单个产物不能超过 {MAX_BYTES} 字节')
    name = _clean_name(filename)
    artifact_id = uuid4().hex[:16]
    with closing(_connect()) as db, db:
        count = db.execute('SELECT COUNT(*) FROM artifacts WHERE owner=?', (owner,)).fetchone()[0]
        while count >= MAX_ARTIFACTS:
            old = db.execute(
                'SELECT id FROM artifacts WHERE owner=? ORDER BY created_at ASC LIMIT 1',
                (owner,),
            ).fetchone()
            if not old:
                break
            _delete_unlocked(db, owner, old[0])
            count -= 1
        path = _blob_path(owner, artifact_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        media = _media_type(name)
        created = _now()
        db.execute(
            'INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)',
            (artifact_id, owner, skill_id[:64], name, media, len(data), created),
        )
    return {
        'id': artifact_id,
        'skill_id': skill_id,
        'filename': name,
        'media_type': media,
        'bytes': len(data),
        'created_at': created,
        'download_url': f'/api/assistant/artifacts/{artifact_id}',
    }


def get_artifact(owner: str, artifact_id: str) -> tuple[dict[str, Any], bytes] | None:
    if not _ID_RE.match(artifact_id or ''):
        return None
    with closing(_connect()) as db:
        row = db.execute(
            'SELECT id, skill_id, filename, media_type, bytes, created_at FROM artifacts WHERE owner=? AND id=?',
            (owner, artifact_id),
        ).fetchone()
    if not row:
        return None
    path = _blob_path(owner, artifact_id)
    if not path.is_file():
        return None
    meta = {
        'id': row[0],
        'skill_id': row[1],
        'filename': row[2],
        'media_type': row[3],
        'bytes': row[4],
        'created_at': row[5],
        'download_url': f'/api/assistant/artifacts/{row[0]}',
    }
    return meta, path.read_bytes()


def _delete_unlocked(db: sqlite3.Connection, owner: str, artifact_id: str) -> None:
    db.execute('DELETE FROM artifacts WHERE owner=? AND id=?', (owner, artifact_id))
    path = _blob_path(owner, artifact_id)
    try:
        path.unlink(missing_ok=True)
    except TypeError:
        if path.exists():
            path.unlink()
