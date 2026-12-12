"""Account-scoped manuscript store for paper Skills (Markdown body)."""
from __future__ import annotations

import re
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

DB_PATH = Path(__file__).resolve().parents[1] / 'assistant-papers.sqlite3'
MAX_PAPERS = 20
MAX_BODY_CHARS = 200_000
MAX_TITLE = 120
_ID_RE = re.compile(r'^[a-z0-9]{8,32}$')


def _connect():
    db = sqlite3.connect(DB_PATH, timeout=2)
    db.execute(
        """CREATE TABLE IF NOT EXISTS papers (
            id TEXT NOT NULL,
            owner TEXT NOT NULL,
            title TEXT NOT NULL,
            body TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (owner, id)
        )"""
    )
    db.execute('CREATE INDEX IF NOT EXISTS papers_owner_updated ON papers(owner, updated_at)')
    return db


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def _clean_title(title: Any) -> str:
    text = str(title or '').strip() or '未命名文稿'
    text = re.sub(r'[\x00-\x1f]', '', text)
    if len(text) > MAX_TITLE:
        raise ValueError(f'标题不能超过 {MAX_TITLE} 字')
    return text


def _clean_body(body: Any) -> str:
    if body is None:
        return ''
    if not isinstance(body, str):
        raise ValueError('正文须为 Markdown 文本')
    if len(body) > MAX_BODY_CHARS:
        raise ValueError(f'正文不能超过 {MAX_BODY_CHARS} 字符')
    if '\x00' in body:
        raise ValueError('正文含非法字符')
    return body


def list_papers(owner: str) -> list[dict[str, Any]]:
    with closing(_connect()) as db:
        rows = db.execute(
            'SELECT id, title, length(body), updated_at FROM papers WHERE owner=? ORDER BY updated_at DESC',
            (owner,),
        ).fetchall()
    return [
        {'id': pid, 'title': title, 'chars': chars, 'updated_at': updated}
        for pid, title, chars, updated in rows
    ]


def get_paper(owner: str, paper_id: str) -> dict[str, Any] | None:
    with closing(_connect()) as db:
        row = db.execute(
            'SELECT id, title, body, updated_at FROM papers WHERE owner=? AND id=?',
            (owner, paper_id),
        ).fetchone()
    if not row:
        return None
    return {'id': row[0], 'title': row[1], 'body': row[2], 'updated_at': row[3]}


def create_paper(owner: str, *, title: str = '', body: str = '') -> dict[str, Any]:
    title = _clean_title(title)
    body = _clean_body(body)
    with closing(_connect()) as db, db:
        count = db.execute('SELECT COUNT(*) FROM papers WHERE owner=?', (owner,)).fetchone()[0]
        if count >= MAX_PAPERS:
            raise ValueError(f'每个账号最多 {MAX_PAPERS} 篇文稿')
        paper_id = uuid4().hex[:16]
        updated = _now()
        db.execute(
            'INSERT INTO papers(id, owner, title, body, updated_at) VALUES (?,?,?,?,?)',
            (paper_id, owner, title, body, updated),
        )
    return {'id': paper_id, 'title': title, 'body': body, 'updated_at': updated}


def update_paper(owner: str, paper_id: str, *, title: str | None = None, body: str | None = None) -> dict[str, Any]:
    current = get_paper(owner, paper_id)
    if not current:
        raise ValueError('文稿不存在')
    next_title = _clean_title(title) if title is not None else current['title']
    next_body = _clean_body(body) if body is not None else current['body']
    updated = _now()
    with closing(_connect()) as db, db:
        db.execute(
            'UPDATE papers SET title=?, body=?, updated_at=? WHERE owner=? AND id=?',
            (next_title, next_body, updated, owner, paper_id),
        )
    return {'id': paper_id, 'title': next_title, 'body': next_body, 'updated_at': updated}


def append_paper(owner: str, paper_id: str, chunk: str) -> dict[str, Any]:
    current = get_paper(owner, paper_id)
    if not current:
        raise ValueError('文稿不存在')
    addition = _clean_body(chunk)
    if not addition.strip():
        raise ValueError('追加内容不能为空')
    sep = '' if not current['body'] or current['body'].endswith('\n') else '\n'
    return update_paper(owner, paper_id, body=current['body'] + sep + addition)


def delete_paper(owner: str, paper_id: str) -> bool:
    with closing(_connect()) as db, db:
        cur = db.execute('DELETE FROM papers WHERE owner=? AND id=?', (owner, paper_id))
        return cur.rowcount > 0


def export_markdown(owner: str, paper_id: str) -> tuple[str, str]:
    from .paper_export import export_markdown as _export_md
    return _export_md(owner, paper_id)
