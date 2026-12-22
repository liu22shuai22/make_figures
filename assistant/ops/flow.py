"""Pure flowchart edit operations. Specs follow frontend/src/flowSpec.ts."""
from __future__ import annotations

import json
from dataclasses import dataclass, field

NODE_TYPES = ("start", "process", "decision", "end")
MAX_NODES, MAX_EDGES = 32, 64
LABEL_MAX, EDGE_LABEL_MAX, TITLE_MAX = 24, 16, 80


class OpError(ValueError):
    pass


@dataclass
class Applied:
    args: dict
    zh: str
    en: str
    creates: set[str] = field(default_factory=set)
    refs: set[str] = field(default_factory=set)


def _nodes(spec: dict) -> list[dict]:
    nodes = spec.get("nodes")
    if not isinstance(nodes, list):
        raise OpError("草稿缺少节点列表")
    return nodes


def _edges(spec: dict) -> list[dict]:
    edges = spec.get("edges")
    if not isinstance(edges, list):
        raise OpError("草稿缺少连线列表")
    return edges


def _text(value, limit: int, what: str, *, allow_empty: bool = False) -> str:
    if not isinstance(value, str):
        raise OpError(f"{what}必须是文字")
    text = value.strip()
    if not text and not allow_empty:
        raise OpError(f"{what}不能为空")
    if len(text) > limit or any(ord(ch) < 32 for ch in text):
        raise OpError(f"{what}最多 {limit} 字且不能含控制字符")
    return text


def _node(spec: dict, ref) -> dict:
    ref = str(ref or "").strip()
    nodes = _nodes(spec)
    for node in nodes:
        if node.get("id") == ref:
            return node
    matches = [node for node in nodes if str(node.get("label", "")).strip() == ref]
    if len(matches) == 1:
        return matches[0]
    if matches:
        raise OpError(f"有多个名为「{ref}」的节点，请改用节点 id")
    raise OpError(f"找不到节点「{ref}」")


def _edge(spec: dict, source: dict, target: dict) -> dict:
    for edge in _edges(spec):
        if edge.get("from") == source["id"] and edge.get("to") == target["id"]:
            return edge
    raise OpError(f"找不到从「{source['label']}」到「{target['label']}」的连线")


def _type(value) -> str:
    if value not in NODE_TYPES:
        raise OpError("节点类型只能是 start / process / decision / end")
    return value


def _new_id(spec: dict) -> str:
    used = {node.get("id") for node in _nodes(spec)}
    index = 1
    while f"ai-node-{index}" in used:
        index += 1
    return f"ai-node-{index}"


def add_node(spec: dict, args: dict) -> Applied:
    label = _text(args.get("label"), LABEL_MAX, "节点名称")
    kind = _type(args.get("type", "process"))
    nodes = _nodes(spec)
    if len(nodes) >= MAX_NODES:
        raise OpError(f"节点已达上限 {MAX_NODES} 个")
    if kind == "start" and any(node.get("type") == "start" for node in nodes):
        raise OpError("流程只能有一个开始节点")
    key = args.get("id")
    if key is not None:
        key = _text(key, 40, "节点 id")
        if any(node.get("id") == key for node in nodes):
            raise OpError(f"节点 id「{key}」已存在")
    else:
        key = _new_id(spec)
    nodes.append({"id": key, "label": label, "type": kind})
    return Applied({"id": key, "label": label, "type": kind},
                   f"新增{_TYPE_ZH[kind]}节点「{label}」", f"Add {kind} node “{label}”",
                   creates={f"node:{key}"})


def delete_node(spec: dict, args: dict) -> Applied:
    node = _node(spec, args.get("node"))
    spec["nodes"] = [item for item in _nodes(spec) if item is not node]
    spec["edges"] = [edge for edge in _edges(spec) if node["id"] not in (edge.get("from"), edge.get("to"))]
    return Applied({"node": node["id"]}, f"删除节点「{node['label']}」及其连线",
                   f"Delete node “{node['label']}” and its edges", refs={f"node:{node['id']}"})


def rename_node(spec: dict, args: dict) -> Applied:
    node = _node(spec, args.get("node"))
    label = _text(args.get("label"), LABEL_MAX, "节点名称")
    if label == node["label"]:
        raise OpError("新名称与原名称相同")
    old, node["label"] = node["label"], label
    return Applied({"node": node["id"], "label": label}, f"把「{old}」改名为「{label}」",
                   f"Rename “{old}” to “{label}”", refs={f"node:{node['id']}"})


def set_node_type(spec: dict, args: dict) -> Applied:
    node = _node(spec, args.get("node"))
    kind = _type(args.get("type"))
    if kind == node["type"]:
        raise OpError("节点已经是这个类型")
    if kind == "start" and any(item.get("type") == "start" for item in _nodes(spec)):
        raise OpError("流程只能有一个开始节点")
    node["type"] = kind
    return Applied({"node": node["id"], "type": kind}, f"把「{node['label']}」改为{_TYPE_ZH[kind]}节点",
                   f"Make “{node['label']}” a {kind} node", refs={f"node:{node['id']}"})


def add_edge(spec: dict, args: dict) -> Applied:
    source, target = _node(spec, args.get("from")), _node(spec, args.get("to"))
    label = _text(args.get("label", ""), EDGE_LABEL_MAX, "连线条件", allow_empty=True)
    edges = _edges(spec)
    if len(edges) >= MAX_EDGES:
        raise OpError(f"连线已达上限 {MAX_EDGES} 条")
    if source is target:
        raise OpError("不能连到自身")
    if source["type"] == "end" or target["type"] == "start":
        raise OpError("结束节点不能有出边，开始节点不能有入边")
    if any(edge.get("from") == source["id"] and edge.get("to") == target["id"] for edge in edges):
        raise OpError("这两个节点之间已有同向连线")
    edges.append({"from": source["id"], "to": target["id"], "label": label})
    suffix_zh, suffix_en = (f"（{label}）", f" ({label})") if label else ("", "")
    return Applied({"from": source["id"], "to": target["id"], "label": label},
                   f"连线「{source['label']}」→「{target['label']}」{suffix_zh}",
                   f"Connect “{source['label']}” → “{target['label']}”{suffix_en}",
                   creates={f"edge:{source['id']}>{target['id']}"},
                   refs={f"node:{source['id']}", f"node:{target['id']}"})


def delete_edge(spec: dict, args: dict) -> Applied:
    source, target = _node(spec, args.get("from")), _node(spec, args.get("to"))
    edge = _edge(spec, source, target)
    spec["edges"] = [item for item in _edges(spec) if item is not edge]
    return Applied({"from": source["id"], "to": target["id"]},
                   f"删除连线「{source['label']}」→「{target['label']}」",
                   f"Delete edge “{source['label']}” → “{target['label']}”",
                   refs={f"edge:{source['id']}>{target['id']}", f"node:{source['id']}", f"node:{target['id']}"})


def set_edge_label(spec: dict, args: dict) -> Applied:
    source, target = _node(spec, args.get("from")), _node(spec, args.get("to"))
    edge = _edge(spec, source, target)
    label = _text(args.get("label", ""), EDGE_LABEL_MAX, "连线条件", allow_empty=True)
    if label == edge.get("label", ""):
        raise OpError("连线条件没有变化")
    edge["label"] = label
    return Applied({"from": source["id"], "to": target["id"], "label": label},
                   f"把「{source['label']}」→「{target['label']}」的条件设为「{label or '无'}」",
                   f"Set edge “{source['label']}” → “{target['label']}” label to “{label}”",
                   refs={f"edge:{source['id']}>{target['id']}", f"node:{source['id']}", f"node:{target['id']}"})


def set_title(spec: dict, args: dict) -> Applied:
    title = _text(args.get("title"), TITLE_MAX, "标题")
    spec["title"] = title
    return Applied({"title": title}, f"把标题改为「{title}」", f"Set title to “{title}”")


_TYPE_ZH = {"start": "开始", "process": "处理", "decision": "判断", "end": "结束"}
_NODE_REF = {"type": "string", "description": "节点 id（优先）或唯一的节点名称"}
_TYPE = {"type": "string", "enum": list(NODE_TYPES)}

OPS = {
    "add_node": (add_node, "新增一个节点；返回新节点 id。新增后还需要用 add_edge 把它连进流程。", {
        "label": {"type": "string", "description": f"节点名称，最多 {LABEL_MAX} 字"},
        "type": {**_TYPE, "description": "start 开始 / process 处理 / decision 判断 / end 结束"},
    }, ["label", "type"]),
    "delete_node": (delete_node, "删除一个节点，同时删除与它相连的所有连线。", {"node": _NODE_REF}, ["node"]),
    "rename_node": (rename_node, "修改节点名称。", {
        "node": _NODE_REF, "label": {"type": "string", "description": f"新名称，最多 {LABEL_MAX} 字"},
    }, ["node", "label"]),
    "set_node_type": (set_node_type, "修改节点类型。", {"node": _NODE_REF, "type": _TYPE}, ["node", "type"]),
    "add_edge": (add_edge, "新增一条有向连线。判断节点的每条出边都要有不同的条件。", {
        "from": _NODE_REF, "to": _NODE_REF,
        "label": {"type": "string", "description": f"条件，最多 {EDGE_LABEL_MAX} 字；普通连线留空"},
    }, ["from", "to"]),
    "delete_edge": (delete_edge, "删除一条连线。", {"from": _NODE_REF, "to": _NODE_REF}, ["from", "to"]),
    "set_edge_label": (set_edge_label, "修改连线条件。", {
        "from": _NODE_REF, "to": _NODE_REF, "label": {"type": "string"},
    }, ["from", "to", "label"]),
    "set_title": (set_title, "修改流程标题。", {"title": {"type": "string"}}, ["title"]),
}

RULES = f"""流程图规则：
- 节点类型 start（开始）/ process（处理）/ decision（判断）/ end（结束）；恰好一个开始，至少一个结束。
- 开始节点不能有入边，结束节点不能有出边；判断节点至少两条出边，每条出边条件不同且非空。
- 每个节点都要从开始可达，并且能走到某个结束。
- 最多 {MAX_NODES} 个节点、{MAX_EDGES} 条连线；节点名称最多 {LABEL_MAX} 字，条件最多 {EDGE_LABEL_MAX} 字。
- 在两个已有节点之间插入新步骤：先 add_node，再 delete_edge 删除原连线，最后用两条 add_edge 接上，原连线的条件放到第一条新连线上。"""


def inspect(spec: dict) -> dict:
    return {
        "title": spec.get("title", ""),
        "nodes": [{"id": n.get("id"), "type": n.get("type"), "label": n.get("label")} for n in _nodes(spec)],
        "edges": [{"from": e.get("from"), "to": e.get("to"), "label": e.get("label", "")} for e in _edges(spec)],
    }


def validate(spec: dict) -> None:
    from er_generator import SpecError
    from flow_generator import parse_flow

    try:
        parse_flow(json.dumps(spec, ensure_ascii=False))
    except SpecError as error:
        raise OpError(str(error)) from None
