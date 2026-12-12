"""Apply draft mutations for Skill Agent (JSON specs). Returns (new_spec, summary) or raises ValueError."""
from __future__ import annotations

import copy
from typing import Any


def apply_tool(kind: str, spec: dict, tool: str, args: dict[str, Any]) -> tuple[dict, str]:
    draft = copy.deepcopy(spec)
    args = args if isinstance(args, dict) else {}
    if tool == 'draft.propose_rename':
        return _rename(kind, draft, args)
    if tool == 'draft.propose_attribute':
        return _add_attribute(kind, draft, args)
    if tool == 'draft.propose_delete_attribute':
        return _delete_attribute(kind, draft, args)
    if tool == 'draft.propose_cardinality':
        return _cardinality(kind, draft, args)
    if tool == 'draft.propose_link':
        return _usecase_link(kind, draft, args)
    if tool == 'draft.propose_node':
        return _usecase_node(kind, draft, args)
    if tool == 'draft.open_review':
        return draft, 'opened_review'
    raise ValueError(f'不支持自动落库的工具：{tool}')


def _rename(kind: str, draft: dict, args: dict) -> tuple[dict, str]:
    old = str(args.get('oldName') or args.get('old') or '').strip()
    new = str(args.get('newName') or args.get('new') or '').strip()
    if not old or not new or len(new) > 24:
        raise ValueError('改名参数无效')
    target = str(args.get('target') or '')
    changed = 0
    if kind == 'er':
        for key in ('entities', 'relations'):
            for index, obj in enumerate(draft.get(key) or []):
                if not isinstance(obj, dict):
                    continue
                prefix = 'entity' if key == 'entities' else 'relation'
                if obj.get('name') == old and (not target or target == f'{prefix}:{index}'):
                    obj['name'] = new
                    changed += 1
                for ai, attr in enumerate(obj.get('attrs') or []):
                    an = attr.get('name') if isinstance(attr, dict) else str(attr).lstrip('*')
                    if an == old and (not target or target == f'{prefix}:{index}:attr:{ai}'):
                        if isinstance(attr, dict):
                            attr['name'] = new
                        else:
                            obj['attrs'][ai] = ('*' + new) if str(attr).startswith('*') else new
                        changed += 1
        # keep relation endpoint names in sync when renaming entities
        if changed:
            for relation in draft.get('relations') or []:
                if not isinstance(relation, dict):
                    continue
                ends = relation.get('entities')
                if isinstance(ends, list):
                    relation['entities'] = [new if e == old else e for e in ends]
                for end_key in ('a', 'b', 'c'):
                    if relation.get(end_key) == old:
                        relation[end_key] = new
    elif kind == 'usecase':
        for key, prefix in (('actors', 'actor'), ('useCases', 'usecase')):
            for index, obj in enumerate(draft.get(key) or []):
                if isinstance(obj, dict) and obj.get('name') == old and (not target or target == f'{prefix}:{index}'):
                    obj['name'] = new
                    changed += 1
        for link in draft.get('associations') or draft.get('links') or []:
            if isinstance(link, dict):
                for field in ('actor', 'useCase', 'from', 'to'):
                    if link.get(field) == old:
                        link[field] = new
    elif kind == 'sequence':
        for index, obj in enumerate(draft.get('participants') or []):
            if isinstance(obj, dict) and obj.get('name') == old and (not target or target == f'participant:{index}'):
                obj['name'] = new
                changed += 1
        for msg in draft.get('messages') or []:
            if not isinstance(msg, dict):
                continue
            if msg.get('from') == old:
                msg['from'] = new
            if msg.get('to') == old:
                msg['to'] = new
            if msg.get('label') == old and (not target or target.startswith('message:')):
                msg['label'] = new
                changed += 1
    else:
        raise ValueError('图种不支持改名落库')
    if not changed:
        raise ValueError(f'未找到可改名为「{new}」的对象「{old}」')
    return draft, f'rename {old} → {new}'


def _add_attribute(kind: str, draft: dict, args: dict) -> tuple[dict, str]:
    if kind != 'er':
        raise ValueError('仅 E-R 支持添加属性')
    owner = str(args.get('owner') or args.get('entity') or args.get('relation') or '').strip()
    name = str(args.get('name') or args.get('newName') or '').strip()
    pk = bool(args.get('pk'))
    if not owner or not name:
        raise ValueError('添加属性参数无效')
    for key in ('entities', 'relations'):
        for obj in draft.get(key) or []:
            if isinstance(obj, dict) and obj.get('name') == owner:
                attrs = list(obj.get('attrs') or [])
                use_dict = bool(attrs) and isinstance(attrs[0], dict)
                attrs.append({'name': name, 'pk': pk} if use_dict else (('*' + name) if pk else name))
                obj['attrs'] = attrs
                return draft, f'add attribute {owner}.{name}'
    raise ValueError(f'未找到对象「{owner}」')


def _delete_attribute(kind: str, draft: dict, args: dict) -> tuple[dict, str]:
    if kind != 'er':
        raise ValueError('仅 E-R 支持删除属性')
    owner = str(args.get('owner') or '').strip()
    name = str(args.get('name') or args.get('oldName') or '').strip()
    if not owner or not name:
        raise ValueError('删除属性参数无效')
    for key in ('entities', 'relations'):
        for obj in draft.get(key) or []:
            if not isinstance(obj, dict) or obj.get('name') != owner:
                continue
            attrs = list(obj.get('attrs') or [])
            next_attrs = []
            removed = False
            for attr in attrs:
                an = attr.get('name') if isinstance(attr, dict) else str(attr).lstrip('*')
                if an == name and not removed:
                    removed = True
                    continue
                next_attrs.append(attr)
            if not removed:
                raise ValueError(f'未找到属性「{owner}.{name}」')
            obj['attrs'] = next_attrs
            return draft, f'delete attribute {owner}.{name}'
    raise ValueError(f'未找到对象「{owner}」')


def _cardinality(kind: str, draft: dict, args: dict) -> tuple[dict, str]:
    if kind != 'er':
        raise ValueError('仅 E-R 支持修改基数')
    relation_index = args.get('relationIndex', args.get('relation_index'))
    endpoint_index = args.get('endpointIndex', args.get('endpoint_index', 0))
    card = str(args.get('card') or args.get('cardinality') or '').strip()
    if card not in {'1', 'm', 'n', 'p'}:
        raise ValueError('基数无效')
    relations = draft.get('relations') or []
    if not isinstance(relation_index, int) or relation_index < 0 or relation_index >= len(relations):
        # allow lookup by relation name
        name = str(args.get('relation') or args.get('relationName') or '').strip()
        relation_index = next((i for i, r in enumerate(relations) if isinstance(r, dict) and r.get('name') == name), None)
    if not isinstance(relation_index, int) or relation_index < 0 or relation_index >= len(relations):
        raise ValueError('联系索引无效')
    relation = relations[relation_index]
    if not isinstance(relation, dict):
        raise ValueError('联系无效')
    cards = list(relation.get('cards') or relation.get('cardinalities') or ['1', 'n'])
    if not isinstance(endpoint_index, int) or endpoint_index not in (0, 1):
        endpoint_index = 0
    while len(cards) < 2:
        cards.append('n')
    cards[endpoint_index] = card
    relation['cards'] = cards
    return draft, f'cardinality relation[{relation_index}].{endpoint_index}={card}'


def _usecase_link(kind: str, draft: dict, args: dict) -> tuple[dict, str]:
    if kind != 'usecase':
        raise ValueError('仅用例图支持关联编辑')
    action = str(args.get('action') or args.get('op') or 'add').strip().lower()
    actor = str(args.get('actor') or '').strip()
    use_case = str(args.get('useCase') or args.get('usecase') or '').strip()
    if not actor or not use_case:
        raise ValueError('关联参数无效')
    key = 'associations' if isinstance(draft.get('associations'), list) else 'links'
    links = list(draft.get(key) or [])
    if action in {'delete', 'remove'}:
        next_links = [link for link in links if not (
            isinstance(link, dict) and (
                (link.get('actor') == actor and link.get('useCase') == use_case)
                or (link.get('from') == actor and link.get('to') == use_case)
            )
        )]
        if len(next_links) == len(links):
            raise ValueError('未找到要删除的关联')
        draft[key] = next_links
        return draft, f'delete link {actor}-{use_case}'
    links.append({'actor': actor, 'useCase': use_case})
    draft[key] = links
    return draft, f'add link {actor}-{use_case}'


def _usecase_node(kind: str, draft: dict, args: dict) -> tuple[dict, str]:
    if kind != 'usecase':
        raise ValueError('仅用例图支持新增节点')
    node_kind = str(args.get('kind') or args.get('nodeKind') or 'usecase').strip().lower()
    name = str(args.get('name') or args.get('newName') or '').strip()
    if not name:
        raise ValueError('节点名称无效')
    if node_kind in {'actor', 'primary', 'secondary'}:
        actors = list(draft.get('actors') or [])
        actors.append({'name': name, 'kind': 'secondary' if node_kind == 'secondary' else 'primary'})
        draft['actors'] = actors
        return draft, f'add actor {name}'
    cases = list(draft.get('useCases') or [])
    cases.append({'name': name})
    draft['useCases'] = cases
    return draft, f'add usecase {name}'
