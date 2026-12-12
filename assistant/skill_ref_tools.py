"""Read Skill bundle references/agents without dumping the whole tree into the prompt."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from . import skill_store

_ALLOWED_ROOTS = ('references/', 'agents/')
_MAX_LIST = 200
_MAX_READ_CHARS = 12_000
_TEXT_SUFFIXES = {
    '.md', '.txt', '.json', '.yaml', '.yml', '.py', '.js', '.ts', '.sh', '.csv',
    '.html', '.xml', '.bib', '.tex', '.rst', '.toml', '.cfg', '.ini',
}


def run_ref_tool(owner: str, skill_id: str, tool: str, args: dict[str, Any]) -> dict[str, Any]:
    args = args if isinstance(args, dict) else {}
    bundle = skill_store.bundle_dir(owner, skill_id)
    if not bundle.is_dir():
        raise ValueError('该 Skill 无本地资源包（请用 zip 重新导入）')
    if tool == 'skill.list_references':
        return _list_refs(bundle, str(args.get('prefix') or args.get('path') or ''))
    if tool == 'skill.read_reference':
        return _read_ref(bundle, str(args.get('path') or args.get('file') or ''))
    raise ValueError(f'未知参考工具：{tool}')


def _safe_rel(raw: str) -> str:
    text = str(raw or '').replace('\\', '/').strip().lstrip('/')
    if not text or text.startswith('/') or '..' in text.split('/'):
        raise ValueError('非法路径')
    if not any(text == root[:-1] or text.startswith(root) for root in _ALLOWED_ROOTS):
        raise ValueError('只能访问 references/ 或 agents/')
    return text


def _list_refs(bundle: Path, prefix: str) -> dict[str, Any]:
    prefix = prefix.replace('\\', '/').strip().lstrip('/')
    if prefix:
        rel = _safe_rel(prefix)
        root = (bundle / rel).resolve()
        if not str(root).startswith(str(bundle.resolve())):
            raise ValueError('路径非法')
        if not root.exists():
            return {'ok': True, 'prefix': rel, 'entries': []}
    else:
        rel = ''
        root = bundle.resolve()

    entries: list[dict[str, Any]] = []
    if root.is_file():
        entries.append({'path': rel, 'kind': 'file', 'bytes': root.stat().st_size})
        return {'ok': True, 'prefix': rel or '.', 'entries': entries}

    for path in sorted(root.rglob('*')):
        if len(entries) >= _MAX_LIST:
            break
        if not path.is_file():
            continue
        item = str(path.relative_to(bundle)).replace('\\', '/')
        if not any(item.startswith(root_name) for root_name in _ALLOWED_ROOTS):
            continue
        if prefix and not (item == rel or item.startswith(rel.rstrip('/') + '/')):
            continue
        entries.append({'path': item, 'kind': 'file', 'bytes': path.stat().st_size})
    return {'ok': True, 'prefix': rel or '.', 'entries': entries, 'truncated': len(entries) >= _MAX_LIST}


def _read_ref(bundle: Path, raw_path: str) -> dict[str, Any]:
    rel = _safe_rel(raw_path)
    path = (bundle / rel).resolve()
    if not str(path).startswith(str(bundle.resolve())) or not path.is_file():
        raise ValueError('参考文件不存在')
    size = path.stat().st_size
    suffix = path.suffix.lower()
    if suffix not in _TEXT_SUFFIXES and size > 64_000:
        return {
            'ok': True,
            'path': rel,
            'bytes': size,
            'binary': True,
            'text': '',
            'note': '二进制或过大，未内联；可用 sandbox 处理 out/。',
        }
    try:
        text = path.read_text(encoding='utf-8', errors='replace')
    except Exception as error:
        raise ValueError(f'无法读取参考：{error}') from error
    truncated = len(text) > _MAX_READ_CHARS
    return {
        'ok': True,
        'path': rel,
        'bytes': size,
        'binary': False,
        'truncated': truncated,
        'text': text[:_MAX_READ_CHARS],
    }
