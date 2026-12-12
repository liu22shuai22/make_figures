"""Paper manuscript tools for Skill Agent (not exposed as top-level chat tools)."""
from __future__ import annotations

from typing import Any

from . import paper_store

# One-step undo per account for the latest write/append in this process turn chain.
_UNDO: dict[str, dict[str, Any]] = {}


def run_paper_tool(owner: str, tool: str, args: dict[str, Any]) -> dict[str, Any]:
    args = args if isinstance(args, dict) else {}
    if tool == 'paper.list':
        return {'ok': True, 'papers': paper_store.list_papers(owner)}
    if tool == 'paper.open':
        paper_id = str(args.get('id') or args.get('paper_id') or '').strip()
        paper = paper_store.get_paper(owner, paper_id)
        if not paper:
            raise ValueError('文稿不存在')
        return {'ok': True, 'paper': paper}
    if tool == 'paper.create':
        paper = paper_store.create_paper(
            owner,
            title=str(args.get('title') or ''),
            body=str(args.get('body') or ''),
        )
        return {'ok': True, 'paper': paper, 'updated': True}
    if tool == 'paper.write':
        paper_id = str(args.get('id') or args.get('paper_id') or '').strip()
        current = paper_store.get_paper(owner, paper_id)
        if not current:
            raise ValueError('文稿不存在')
        _UNDO[owner] = {'id': paper_id, 'title': current['title'], 'body': current['body']}
        title = args.get('title')
        body = args.get('body')
        if body is None:
            raise ValueError('paper.write 需要 body')
        paper = paper_store.update_paper(
            owner,
            paper_id,
            title=str(title) if title is not None else None,
            body=str(body),
        )
        return {'ok': True, 'paper': paper, 'updated': True, 'undo': True}
    if tool == 'paper.append':
        paper_id = str(args.get('id') or args.get('paper_id') or '').strip()
        chunk = args.get('text') or args.get('chunk') or args.get('body')
        if chunk is None:
            raise ValueError('paper.append 需要 text')
        current = paper_store.get_paper(owner, paper_id)
        if not current:
            raise ValueError('文稿不存在')
        _UNDO[owner] = {'id': paper_id, 'title': current['title'], 'body': current['body']}
        paper = paper_store.append_paper(owner, paper_id, str(chunk))
        return {'ok': True, 'paper': paper, 'updated': True, 'undo': True}
    if tool == 'paper.undo':
        snap = _UNDO.pop(owner, None)
        if not snap:
            raise ValueError('没有可撤销的文稿修改')
        paper = paper_store.update_paper(owner, snap['id'], title=snap['title'], body=snap['body'])
        return {'ok': True, 'paper': paper, 'updated': True, 'undone': True}
    raise ValueError(f'未知文稿工具：{tool}')


def peek_undo(owner: str) -> dict[str, Any] | None:
    return _UNDO.get(owner)
