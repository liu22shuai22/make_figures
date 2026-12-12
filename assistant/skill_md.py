"""Parse SKILL.md / zip packages into a SkillPackage dict (diagram or general)."""
from __future__ import annotations

import io
import re
import zipfile
from typing import Any

from .skill_package import SkillPackage

_KNOWN = frozenset({
    'name', 'id', 'description', 'version', 'diagram_kind', 'diagram-kind', 'kind',
    'triggers', 'tool', 'schema_version', 'schema-version',
    'mode', 'tools', 'permissions', 'permissions.exec', 'permissions.network',
    'entrypoints', 'has_scripts',
})
_DIAGRAM = {'er', 'usecase', 'sequence'}
_GENERAL_KIND = {'any', '*', 'general', 'all', 'none'}
_ID_RE = re.compile(r'^[a-z][a-z0-9-]{2,63}$')
_MAX_ZIP_BYTES = 12_000_000  # GitHub monorepo zip of academic skills
_MAX_ZIP_FILES = 320  # per skill tree
_MAX_SKILL_FILES = 320
_MAX_ZIP_FILES_ARCHIVE = 900  # whole monorepo archive
_MAX_FILE_BYTES = 1_000_000  # academic packs include ~800KB example media
_MAX_SKILL_MD_BYTES = 64_000
_MAX_INSTRUCTIONS = 48_000
_MAX_DESCRIPTION = 1024
_MAX_ENTRYPOINTS = 64
_BUNDLE_PREFIXES = ('scripts/', 'assets/', 'references/', 'agents/')
_NESTED_SCRIPT_SUFFIXES = ('.py', '.js', '.mjs', '.sh')


def parse_skill_md(text: str, *, has_scripts: bool = False, entrypoints: list[dict] | None = None) -> dict[str, Any]:
    if not isinstance(text, str):
        raise ValueError('Skill Markdown 须为文本')
    package = _parse_skill_md_raw(text, has_scripts=has_scripts, entrypoints=entrypoints)
    return SkillPackage.model_validate(package).model_dump(mode='python')


def package_from_import(body: dict) -> dict[str, Any]:
    """Accept markdown, zip bytes (base64), or a SkillPackage dict (builtin Install).

    Zip may contain one Skill or a monorepo with multiple */SKILL.md trees; returns the first
    package for backward compatibility. Prefer packages_from_import for multi-install.
    """
    packages = packages_from_import(body)
    return packages[0]


def packages_from_import(body: dict) -> list[dict[str, Any]]:
    """Like package_from_import, but returns every Skill found in a monorepo zip."""
    if not isinstance(body, dict):
        raise ValueError('Skill 包无效')
    if 'zip_base64' in body or 'zip' in body:
        if set(body) - {'zip_base64', 'zip', 'format'}:
            raise ValueError('Zip 导入只能包含 zip 字段')
        raw = body.get('zip_base64') or body.get('zip')
        if not isinstance(raw, str):
            raise ValueError('zip 须为 base64 字符串')
        import base64
        try:
            data = base64.b64decode(raw, validate=True)
        except Exception as error:
            raise ValueError('zip base64 无效') from error
        return parse_skill_zip_all(data)
    if 'markdown' in body:
        if set(body) - {'markdown', 'format'}:
            raise ValueError('Markdown 导入只能包含 markdown 字段')
        md = body.get('markdown')
        if not isinstance(md, str):
            raise ValueError('markdown 须为字符串')
        return [parse_skill_md(md)]
    return [SkillPackage.model_validate(body).model_dump(mode='python')]


def parse_skill_zip(data: bytes) -> dict[str, Any]:
    return parse_skill_zip_all(data)[0]


def parse_skill_zip_all(data: bytes) -> list[dict[str, Any]]:
    if not isinstance(data, (bytes, bytearray)):
        raise ValueError('zip 无效')
    if len(data) > _MAX_ZIP_BYTES:
        raise ValueError(f'Skill zip 不能超过 {_MAX_ZIP_BYTES // 1_000_000} MB')
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as error:
        raise ValueError('不是有效的 zip') from error
    names = [info.filename.replace('\\', '/') for info in archive.infolist() if not info.is_dir()]
    if len(names) > _MAX_ZIP_FILES_ARCHIVE:
        raise ValueError(f'zip 内文件过多（最多 {_MAX_ZIP_FILES_ARCHIVE}）')
    for name in names:
        if name.startswith('/') or name.startswith('../') or '/../' in f'/{name}/':
            raise ValueError('zip 含非法路径')
        info = archive.getinfo(name)
        if info.file_size > _MAX_FILE_BYTES:
            raise ValueError(f'文件过大：{name}')

    skill_mds = sorted(n for n in names if _is_top_level_skill_md(n))
    if not skill_mds:
        raise ValueError('zip 内缺少 SKILL.md（勿只含 references 内嵌套的 SKILL.md）')

    packages: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for md_name in skill_mds:
        root = ''
        if '/' in md_name:
            root = md_name.rsplit('/', 1)[0] + '/'
        member_map: dict[str, str] = {}
        for archive_name in names:
            path = archive_name.replace('\\', '/')
            if root:
                if path == md_name:
                    member_map['SKILL.md'] = archive_name
                    continue
                if not path.startswith(root):
                    continue
                rel = path[len(root):]
            else:
                rel = path
            if not rel or rel.endswith('/'):
                continue
            member_map[rel] = archive_name
        if 'SKILL.md' not in member_map and md_name.replace('\\', '/').split('/')[-1].lower() == 'skill.md':
            member_map['SKILL.md'] = md_name
        package = _package_from_member_map(archive, member_map)
        if package['id'] in seen_ids:
            continue
        seen_ids.add(package['id'])
        packages.append(package)
    if not packages:
        raise ValueError('zip 内没有可安装的 Skill')
    return packages


def _package_from_member_map(archive: zipfile.ZipFile, member_map: dict[str, str]) -> dict[str, Any]:
    """Build one SkillPackage from archive paths remapped to skill-root relative names."""
    rel_names = sorted(member_map.keys())
    if len(rel_names) > _MAX_SKILL_FILES:
        raise ValueError(f'单个 Skill 文件过多（最多 {_MAX_SKILL_FILES}）')
    md_rel = next((n for n in rel_names if n.lower() == 'skill.md'), None)
    if md_rel is None:
        raise ValueError('zip 内缺少 SKILL.md')
    markdown = archive.read(member_map[md_rel]).decode('utf-8')
    scripts = sorted(n for n in rel_names if n.startswith('scripts/'))
    nested_scripts = sorted(n for n in rel_names if _is_nested_exec_script(n))
    assets = sorted(n for n in rel_names if n.startswith('assets/'))
    references = sorted(n for n in rel_names if n.startswith('references/'))
    agents = sorted(n for n in rel_names if n.startswith('agents/'))
    for rel in rel_names:
        if rel.lower() == 'skill.md':
            continue
        if rel.startswith(_BUNDLE_PREFIXES):
            continue
        if '/' not in rel and rel.lower().endswith('.md'):
            continue
        # Ignore monorepo noise at skill root (LICENSE, README, etc.)
        if '/' not in rel:
            continue
        raise ValueError(f'zip 含不允许的路径：{rel}')
    raw_package = _parse_skill_md_raw(markdown)
    exec_paths = _dedupe_paths([*_filter_exec_scripts(scripts), *nested_scripts])[:_MAX_ENTRYPOINTS]
    if exec_paths:
        raw_package['mode'] = 'agent'
        raw_package['schema_version'] = 2
        raw_package['has_scripts'] = True
        perms = dict(raw_package.get('permissions') or {})
        perms['exec'] = True
        perms.setdefault('network', False)
        raw_package['permissions'] = perms
        tools = list(raw_package.get('tools') or [])
        if 'sandbox.exec' not in tools:
            tools.append('sandbox.exec')
        raw_package['tools'] = tools
        raw_package['entrypoints'] = [{'path': path, 'runtime': _guess_runtime(path)} for path in exec_paths]
    else:
        raw_package['has_scripts'] = False
        raw_package.setdefault('entrypoints', [])
    files = {
        rel: archive.read(member_map[rel])
        for rel in rel_names
        if rel.startswith(_BUNDLE_PREFIXES) or rel.lower() == 'skill.md'
    }
    validated = SkillPackage.model_validate(raw_package).model_dump(mode='python')
    validated['_bundle_files'] = files
    validated['_bundle_assets'] = assets + references + agents
    return validated


def _is_top_level_skill_md(path: str) -> bool:
    """True for package roots like skill/SKILL.md; false for references/**/SKILL.md."""
    parts = path.replace('\\', '/').split('/')
    if not parts or parts[-1].lower() != 'skill.md':
        return False
    blocked = {'references', 'agents', 'scripts', 'assets', 'examples'}
    return not any(part.lower() in blocked for part in parts[:-1])


def _is_nested_exec_script(path: str) -> bool:
    text = path.replace('\\', '/')
    if text.endswith('/') or not text.startswith('references/') or '/scripts/' not in text:
        return False
    lower = text.lower()
    if lower.endswith('.ps1'):
        return False
    return lower.endswith(_NESTED_SCRIPT_SUFFIXES)


def _filter_exec_scripts(paths: list[str]) -> list[str]:
    out: list[str] = []
    for path in paths:
        lower = path.lower()
        if lower.endswith('.ps1'):
            continue
        out.append(path)
    return out


def _dedupe_paths(paths: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for path in paths:
        key = path.replace('\\', '/')
        if key in seen:
            continue
        seen.add(key)
        out.append(key)
    return out


def _parse_skill_md_raw(
    text: str,
    *,
    has_scripts: bool = False,
    entrypoints: list[dict] | None = None,
) -> dict[str, Any]:
    raw = text.lstrip('\ufeff').lstrip()
    if len(raw.encode('utf-8')) > _MAX_SKILL_MD_BYTES:
        raise ValueError('SKILL.md 不能超过 64 KB')
    meta, body = _split_frontmatter(raw)
    fields = _parse_frontmatter(meta)
    name = _require_str(fields, 'name', 60)
    description_raw = _require_str(fields, 'description', 10_000)
    description = description_raw[:_MAX_DESCRIPTION]
    instructions = body.strip()
    overflow = ''
    if len(description_raw) > _MAX_DESCRIPTION:
        overflow = description_raw[_MAX_DESCRIPTION:].strip()
    if overflow:
        instructions = (f'[description continued]\n{overflow}\n\n{instructions}').strip() if instructions else overflow
    if not instructions:
        raise ValueError('SKILL.md 正文不能为空（正文即审查/Agent 指导）')
    if len(instructions) > _MAX_INSTRUCTIONS:
        raise ValueError(f'指导正文不能超过 {_MAX_INSTRUCTIONS} 字')
    skill_id = _as_str(fields.get('id')) or _slug_id(name)
    if not skill_id or not _ID_RE.match(skill_id):
        raise ValueError('缺少合法 id（^[a-z][a-z0-9-]{2,63}$），或无法从 name 生成；请显式写 id')
    diagram = _as_diagram_kind(fields)
    version = _as_str(fields.get('version')) or '1.0.0'
    if not re.match(r'^\d+\.\d+\.\d+$', version):
        raise ValueError('version 须为 x.y.z')
    mode_raw = _as_str(fields.get('mode'))
    if mode_raw:
        mode = mode_raw.lower()
    elif diagram is None:
        mode = 'agent'
    else:
        mode = 'review'
    if mode not in {'review', 'agent'}:
        raise ValueError('mode 须为 review 或 agent')
    if mode == 'review' and diagram is None:
        raise ValueError('review 模式必须指定 diagram_kind（er / usecase / sequence）')
    schema = fields.get('schema_version', fields.get('schema-version', 2 if mode == 'agent' else 1))
    if schema not in (1, 2, '1', '2'):
        raise ValueError('schema_version 只能为 1 或 2')
    schema_version = int(schema)
    tool = _as_str(fields.get('tool')) or 'draft.review_skill'
    if tool != 'draft.review_skill':
        raise ValueError('tool 只能为 draft.review_skill')
    parsed_entrypoints = entrypoints if entrypoints is not None else _as_entrypoints(fields.get('entrypoints'))
    return {
        'schema_version': max(schema_version, 2 if mode == 'agent' else 1),
        'id': skill_id,
        'name': name,
        'version': version,
        'description': description,
        'diagram_kind': diagram,
        'triggers': _as_triggers(fields.get('triggers'), name),
        'instructions': instructions,
        'tool': 'draft.review_skill',
        'mode': mode,
        'tools': _as_str_list(fields.get('tools')),
        'permissions': _as_permissions(fields),
        'entrypoints': parsed_entrypoints,
        'has_scripts': bool(has_scripts or parsed_entrypoints),
    }


def _as_diagram_kind(fields: dict[str, Any]) -> str | None:
    diagram = (
        _as_str(fields.get('diagram_kind'))
        or _as_str(fields.get('diagram-kind'))
        or _as_str(fields.get('kind'))
    )
    if diagram is None:
        return None
    key = diagram.lower()
    if key in _GENERAL_KIND:
        return None
    if key not in _DIAGRAM:
        raise ValueError('diagram_kind 须为 er、usecase、sequence，或留空/any 表示通用')
    return key


def _guess_runtime(path: str) -> str:
    lower = path.lower()
    if lower.endswith('.py'):
        return 'python'
    if lower.endswith('.js') or lower.endswith('.mjs'):
        return 'node'
    return 'sh'


def _split_frontmatter(text: str) -> tuple[str, str]:
    if not text.startswith('---'):
        raise ValueError('SKILL.md 须以 YAML frontmatter（---）开头')
    rest = text[3:]
    if rest.startswith('\r\n'):
        rest = rest[2:]
    elif rest.startswith('\n'):
        rest = rest[1:]
    else:
        raise ValueError('SKILL.md frontmatter 格式无效')
    for marker in ('\n---\n', '\n---\r\n', '\n---'):
        index = rest.find(marker)
        if index >= 0:
            meta = rest[:index]
            body = rest[index + len(marker):]
            if marker == '\n---' and body.startswith('\n'):
                body = body[1:]
            elif marker == '\n---' and body.startswith('\r\n'):
                body = body[2:]
            return meta, body
    raise ValueError('SKILL.md frontmatter 未闭合')


def _parse_frontmatter(meta: str) -> dict[str, Any]:
    result: dict[str, Any] = {}
    lines = meta.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip() or line.lstrip().startswith('#'):
            i += 1
            continue
        if line[:1].isspace():
            raise ValueError('frontmatter 缩进无效')
        if ':' not in line:
            raise ValueError(f'frontmatter 无法解析：{line[:40]}')
        key, _, value = line.partition(':')
        key = key.strip()
        if not key or any(ch in key for ch in ' \t{}[]'):
            raise ValueError('frontmatter 键名无效')
        value = value.strip()
        if key not in _KNOWN and not key.startswith('permissions.'):
            i += 1
            while i < len(lines) and (lines[i].startswith('  ') or lines[i].startswith('\t') or lines[i].startswith('- ')):
                i += 1
            continue
        if value == '' or value == '|' or value == '>':
            items: list[Any] = []
            nested: dict[str, Any] = {}
            i += 1
            while i < len(lines):
                item = lines[i]
                if item.startswith('  - ') or item.startswith('\t- ') or item.startswith('- '):
                    raw_item = item.split('-', 1)[1].strip()
                    if raw_item.startswith('{') or ':' in raw_item:
                        entry: dict[str, str] = {}
                        for part in re.split(r'\s+', raw_item):
                            if ':' in part:
                                k, _, v = part.partition(':')
                                entry[k.strip()] = _unquote(v.strip())
                        items.append(entry if entry else _unquote(raw_item))
                    else:
                        items.append(_unquote(raw_item))
                    i += 1
                    continue
                if item.startswith('  ') or item.startswith('\t'):
                    nested_line = item.strip()
                    if nested_line.startswith('- '):
                        i += 1
                        continue
                    if ':' in nested_line and not items:
                        nk, _, nv = nested_line.partition(':')
                        nested[nk.strip()] = _unquote(nv.strip())
                        i += 1
                        continue
                    if items and isinstance(items[-1], str):
                        items[-1] = (items[-1] + ' ' + item.strip()).strip()
                        i += 1
                        continue
                    raise ValueError('不支持多行标量 frontmatter，请把长文放到正文')
                break
            if nested and not items:
                result[key] = nested
            else:
                result[key] = items
            continue
        result[key] = _unquote(value)
        i += 1
    return result


def _unquote(value: str) -> str:
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
        return value[1:-1]
    return value


def _as_str(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        text = value.strip()
        return text or None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    return None


def _require_str(fields: dict[str, Any], key: str, max_len: int) -> str:
    text = _as_str(fields.get(key))
    if not text:
        raise ValueError(f'缺少 {key}')
    if len(text) > max_len:
        raise ValueError(f'{key} 过长')
    return text


def _as_triggers(value: Any, name: str) -> list[str]:
    if value is None or value == []:
        return [name]
    if isinstance(value, str):
        items = [part.strip() for part in re.split(r'[,，]', value) if part.strip()]
    elif isinstance(value, list):
        items = []
        for item in value:
            text = _as_str(item)
            if text:
                items.append(text)
    else:
        raise ValueError('triggers 须为字符串或列表')
    if not items or len(items) > 8:
        raise ValueError('triggers 须为 1–8 项')
    if any(not t or len(t) > 60 for t in items):
        raise ValueError('触发词长度须为 1–60 字')
    return items


def _as_str_list(value: Any) -> list[str]:
    if value is None or value == []:
        return []
    if isinstance(value, str):
        return [part.strip() for part in re.split(r'[,，]', value) if part.strip()]
    if isinstance(value, list):
        return [text for text in (_as_str(item) for item in value) if text]
    raise ValueError('tools 须为字符串或列表')


def _as_permissions(fields: dict[str, Any]) -> dict[str, Any]:
    raw = fields.get('permissions')
    exec_flag = False
    network_flag = False
    if isinstance(raw, dict):
        exec_flag = bool(raw.get('exec'))
        network_flag = str(raw.get('network')).lower() in {'1', 'true', 'yes', 'on'}
    elif isinstance(raw, list):
        pass
    nested_exec = fields.get('permissions.exec')
    if nested_exec is not None:
        exec_flag = str(nested_exec).lower() in {'1', 'true', 'yes', 'on'}
    nested_net = fields.get('permissions.network')
    if nested_net is not None:
        network_flag = str(nested_net).lower() in {'1', 'true', 'yes', 'on'}
    return {'exec': exec_flag, 'network': network_flag}


def _as_entrypoints(value: Any) -> list[dict[str, str]]:
    from .skill_package import entrypoint_path_ok

    if value is None or value == []:
        return []
    if not isinstance(value, list):
        raise ValueError('entrypoints 须为列表')
    items: list[dict[str, str]] = []
    for item in value:
        if isinstance(item, str):
            path = item.replace('\\', '/').strip().lstrip('/')
            if not path.startswith('scripts/') and not path.startswith('references/'):
                path = f'scripts/{path}'
            if not entrypoint_path_ok(path):
                raise ValueError(f'entrypoint 路径无效：{path}')
            items.append({'path': path, 'runtime': _guess_runtime(path)})
        elif isinstance(item, dict):
            path = _as_str(item.get('path'))
            if not path:
                raise ValueError('entrypoint 缺少 path')
            path = path.replace('\\', '/').strip().lstrip('/')
            if not path.startswith('scripts/') and not path.startswith('references/'):
                path = f'scripts/{path}'
            if not entrypoint_path_ok(path):
                raise ValueError(f'entrypoint 路径无效：{path}')
            runtime = _as_str(item.get('runtime')) or _guess_runtime(path)
            items.append({'path': path, 'runtime': runtime})
        else:
            raise ValueError('entrypoint 无效')
    if len(items) > _MAX_ENTRYPOINTS:
        raise ValueError(f'entrypoints 最多 {_MAX_ENTRYPOINTS} 项')
    return items


def _slug_id(name: str) -> str | None:
    slug = re.sub(r'[^a-zA-Z0-9]+', '-', name).strip('-').lower()
    slug = re.sub(r'-{2,}', '-', slug)
    return slug if _ID_RE.match(slug) else None
