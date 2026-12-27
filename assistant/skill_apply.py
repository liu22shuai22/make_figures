"""Apply draft mutations for Skill Agent (JSON specs). Returns (new_spec, summary) or raises ValueError."""
from __future__ import annotations

import copy
from typing import Any

from . import ops
from .tools.single_ops import (
    add_attribute_steps,
    cardinality_steps,
    delete_attribute_steps,
    link_steps,
    node_steps,
    rename_steps,
    try_ops,
)


def apply_tool(kind: str, spec: dict, tool: str, args: dict[str, Any]) -> tuple[dict, str]:
    draft = copy.deepcopy(spec)
    args = args if isinstance(args, dict) else {}
    if tool == "draft.open_review":
        return draft, "opened_review"
    try:
        steps = _steps(kind, draft, tool, args)
        got, error = try_ops(kind, draft, steps)
    except (ops.OpError, KeyError, IndexError, TypeError, ValueError) as exc:
        raise ValueError(str(exc)) from exc
    if not got:
        raise ValueError(error or "修改未能应用")
    _records, working = got
    summary = "；".join(item.zh for _name, item in _records)
    return working, summary


def _steps(kind: str, draft: dict, tool: str, args: dict) -> list[tuple[str, dict]]:
    if tool == "draft.propose_rename":
        return _rename(kind, draft, args)
    if tool == "draft.propose_attribute":
        return _add_attribute(kind, draft, args)
    if tool == "draft.propose_delete_attribute":
        return _delete_attribute(kind, draft, args)
    if tool == "draft.propose_cardinality":
        return _cardinality(kind, draft, args)
    if tool == "draft.propose_link":
        return _usecase_link(kind, draft, args)
    if tool == "draft.propose_node":
        return _usecase_node(kind, draft, args)
    raise ValueError(f"不支持自动落库的工具：{tool}")


def _rename(kind: str, draft: dict, args: dict) -> list[tuple[str, dict]]:
    from .tools.rename import catalog, resolve
    old = str(args.get("oldName") or args.get("old") or "").strip()
    new = str(args.get("newName") or args.get("new") or "").strip()
    intent = {"oldName": old, "newName": new}
    for key in ("kind", "owner"):
        if args.get(key):
            intent[key] = str(args[key])
    choices = resolve(intent, catalog(draft, kind))
    target = str(args.get("target") or "")
    if target:
        choices = [choice for choice in choices if choice["target"] == target]
    if len(choices) != 1:
        raise ValueError(f"未找到可改名为「{new}」的对象「{old}」")
    return rename_steps(kind, draft, choices[0])


def _add_attribute(kind: str, draft: dict, args: dict) -> list[tuple[str, dict]]:
    from .tools.attribute import resolve_attribute
    if kind != "er":
        raise ValueError("仅 E-R 支持添加属性")
    owner = str(args.get("owner") or args.get("entity") or args.get("relation") or "").strip()
    name = str(args.get("name") or args.get("newName") or "").strip()
    choices, reason = resolve_attribute({"owner": owner, "name": name, "pk": bool(args.get("pk"))}, draft)
    if len(choices) != 1:
        raise ValueError(reason or f"未找到对象「{owner}」")
    return add_attribute_steps(draft, choices[0])


def _delete_attribute(kind: str, draft: dict, args: dict) -> list[tuple[str, dict]]:
    from .tools.delete_attribute import resolve_delete_attribute
    if kind != "er":
        raise ValueError("仅 E-R 支持删除属性")
    owner = str(args.get("owner") or "").strip()
    name = str(args.get("name") or args.get("oldName") or "").strip()
    choices, reason = resolve_delete_attribute({"owner": owner, "name": name}, draft)
    if len(choices) != 1:
        raise ValueError("主键属性不能通过助手删除" if reason == "primary" else f"未找到属性「{owner}.{name}」")
    return delete_attribute_steps(draft, choices[0])


def _cardinality(kind: str, draft: dict, args: dict) -> list[tuple[str, dict]]:
    if kind != "er":
        raise ValueError("仅 E-R 支持修改基数")
    relations = draft.get("relations") or []
    relation_index = args.get("relationIndex", args.get("relation_index"))
    if not isinstance(relation_index, int):
        name = str(args.get("relation") or args.get("relationName") or "").strip()
        relation_index = next((i for i, item in enumerate(relations) if isinstance(item, dict) and item.get("name") == name), None)
    endpoint_index = args.get("endpointIndex", args.get("endpoint_index", 0))
    card = str(args.get("card") or args.get("cardinality") or "").strip()
    if not isinstance(relation_index, int) or not isinstance(endpoint_index, int) or card not in {"1", "m", "n", "p"}:
        raise ValueError("基数无效")
    return cardinality_steps(draft, {"relationIndex": relation_index, "endpointIndex": endpoint_index, "card": card})


def _usecase_link(kind: str, draft: dict, args: dict) -> list[tuple[str, dict]]:
    from .tools.usecase_link import resolve_link
    if kind != "usecase":
        raise ValueError("仅用例图支持关联编辑")
    action = str(args.get("operation") or args.get("action") or args.get("op") or "add").strip().lower()
    if action in {"remove"}:
        action = "delete"
    actor = str(args.get("actor") or "").strip()
    use_case = str(args.get("useCase") or args.get("usecase") or "").strip()
    choices, error = resolve_link({"operation": "delete" if action in {"delete"} else "add",
                                   "actor": actor, "useCase": use_case}, draft)
    if not choices:
        raise ValueError(error or "关联参数无效")
    return link_steps(choices[0])


def _usecase_node(kind: str, draft: dict, args: dict) -> list[tuple[str, dict]]:
    from .tools.usecase_node import resolve_node
    if kind != "usecase":
        raise ValueError("仅用例图支持新增节点")
    node_kind = str(args.get("kind") or args.get("nodeKind") or "usecase").strip().lower()
    actor_kind = "secondary" if node_kind == "secondary" or args.get("actorKind") == "secondary" else "primary"
    if node_kind in {"primary", "secondary"}:
        node_kind = "actor"
    name = str(args.get("name") or args.get("newName") or "").strip()
    peer = str(args.get("peer") or "").strip()
    choices, error = resolve_node({"kind": "actor" if node_kind == "actor" else "usecase",
                                   "name": name, "peer": peer, "actorKind": actor_kind}, draft)
    if len(choices) != 1:
        raise ValueError(error or "请指定要关联的已有对象")
    return node_steps(choices[0])
