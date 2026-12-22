"""Pure sequence-diagram edit operations. Specs follow toSequenceJson in frontend/src/sequenceSpec.ts."""
from __future__ import annotations

import copy

from sequence_generator import MAX_LABEL, MAX_MESSAGES, MAX_PARTICIPANTS

from .base import Applied, OpError, text

PARTICIPANT_KINDS = ("actor", "object")
MESSAGE_TYPES = ("sync", "async", "return")
_KIND_ZH = {"actor": "角色", "object": "对象"}
_TYPE_ZH = {"sync": "同步", "async": "异步", "return": "返回"}
_TYPE_ALIAS = {
    "sync": "sync", "同步": "sync", "call": "sync", "request": "sync",
    "async": "async", "异步": "async", "signal": "async",
    "return": "return", "返回": "return", "reply": "return", "response": "return",
}


def _name(value, what: str) -> str:
    return text(value, MAX_LABEL, what)


def _canon(spec: dict) -> dict:
    participants = spec.get("participants", spec.get("lifelines"))
    messages = spec.get("messages")
    if not isinstance(participants, list) or not isinstance(messages, list):
        raise OpError("草稿缺少参与者或消息列表")
    spec.pop("lifelines", None)
    out = []
    for item in participants:
        if isinstance(item, dict):
            name = str(item.get("name") or item.get("label") or "").strip()
            kind = "actor" if str(item.get("kind") or item.get("type") or "").lower() in {"actor", "角色", "用户", "人", "参与者"} else "object"
        else:
            name, kind = str(item).strip(), "object"
        out.append({"name": name, "kind": kind})
    spec["participants"] = out
    names = {item["name"] for item in out}
    cleaned = []
    for item in messages:
        if not isinstance(item, dict):
            raise OpError("消息格式无效")
        cleaned.append({
            "from": str(item.get("from") or item.get("source") or "").strip(),
            "to": str(item.get("to") or item.get("target") or "").strip(),
            "label": str(item.get("label") or item.get("name") or "").strip(),
            "type": _TYPE_ALIAS.get(str(item.get("type") or item.get("kind") or "sync").lower(), "sync"),
        })
        if cleaned[-1]["from"] not in names or cleaned[-1]["to"] not in names:
            raise OpError("有消息引用了不存在的参与者")
    spec["messages"] = cleaned
    spec["kind"] = "sequence"
    return spec


def _participant(spec: dict, ref) -> dict:
    ref = str(ref or "").strip()
    for item in spec["participants"]:
        if item["name"] == ref:
            return item
    raise OpError(f"找不到参与者「{ref}」")


def _kind(value) -> str:
    raw = str(value or "object").strip().lower()
    kind = {"actor": "actor", "角色": "actor", "object": "object", "对象": "object"}.get(raw)
    if kind is None:
        raise OpError("参与者类型只能是 actor（角色）或 object（对象）")
    return kind


def _msg_type(value) -> str:
    kind = _TYPE_ALIAS.get(str(value or "sync").strip().lower())
    if kind is None:
        raise OpError("消息类型只能是 sync（同步）、async（异步）或 return（返回）")
    return kind


def _message(spec: dict, args: dict) -> tuple[int, dict]:
    index = args.get("index")
    if not isinstance(index, int) or isinstance(index, bool) or not 1 <= index <= len(spec["messages"]):
        raise OpError(f"消息序号 index 须为 1 到 {len(spec['messages'])}，可先 inspect_draft 查看")
    message = spec["messages"][index - 1]
    label = args.get("label")
    if isinstance(label, str) and label.strip() and label.strip() != message["label"]:
        raise OpError(f"第 {index} 条消息是「{message['label']}」，不是「{label.strip()}」，请重新 inspect_draft")
    return index - 1, message


def add_participant(spec: dict, args: dict) -> Applied:
    _canon(spec)
    name = _name(args.get("name"), "参与者名称")
    kind = _kind(args.get("kind"))
    if any(item["name"] == name for item in spec["participants"]):
        raise OpError(f"已有参与者「{name}」")
    if len(spec["participants"]) >= MAX_PARTICIPANTS:
        raise OpError(f"参与者已达上限 {MAX_PARTICIPANTS} 个")
    spec["participants"].append({"name": name, "kind": kind})
    return Applied({"name": name, "kind": kind}, f"新增{_KIND_ZH[kind]}参与者「{name}」",
                   f"Add {kind} participant “{name}”", creates={f"p:{name}"})


def delete_participant(spec: dict, args: dict) -> Applied:
    _canon(spec)
    item = _participant(spec, args.get("participant"))
    name = item["name"]
    gone = [i for i, msg in enumerate(spec["messages"], 1) if name in (msg["from"], msg["to"])]
    spec["participants"].remove(item)
    spec["messages"] = [msg for msg in spec["messages"] if name not in (msg["from"], msg["to"])]
    return Applied({"participant": name}, f"删除参与者「{name}」及其 {len(gone)} 条消息",
                   f"Delete participant “{name}” and {len(gone)} message(s)", refs={f"p:{name}"})


def rename_participant(spec: dict, args: dict) -> Applied:
    _canon(spec)
    item = _participant(spec, args.get("participant"))
    name = _name(args.get("name"), "参与者名称")
    if name == item["name"]:
        raise OpError("新名称与原名称相同")
    if any(other["name"] == name for other in spec["participants"]):
        raise OpError(f"已有参与者「{name}」")
    old = item["name"]
    item["name"] = name
    for msg in spec["messages"]:
        msg["from"] = name if msg["from"] == old else msg["from"]
        msg["to"] = name if msg["to"] == old else msg["to"]
    return Applied({"participant": old, "name": name}, f"把参与者「{old}」改名为「{name}」",
                   f"Rename participant “{old}” to “{name}”", creates={f"p:{name}"}, refs={f"p:{old}"})


def set_participant_kind(spec: dict, args: dict) -> Applied:
    _canon(spec)
    item = _participant(spec, args.get("participant"))
    kind = _kind(args.get("kind"))
    if item["kind"] == kind:
        raise OpError("参与者已经是这个类型")
    item["kind"] = kind
    return Applied({"participant": item["name"], "kind": kind},
                   f"把参与者「{item['name']}」改为{_KIND_ZH[kind]}",
                   f"Make participant “{item['name']}” {kind}", refs={f"p:{item['name']}"})


def _place(spec: dict, args: dict) -> int:
    """Insertion index: after message N, or at the end."""
    after = args.get("after")
    if after in (None, "", 0):
        return len(spec["messages"])
    if not isinstance(after, int) or isinstance(after, bool) or not 1 <= after <= len(spec["messages"]):
        raise OpError(f"after 须为 1 到 {len(spec['messages'])} 的消息序号；省略则加在最后")
    return after


def add_message(spec: dict, args: dict) -> Applied:
    _canon(spec)
    source = _participant(spec, args.get("from"))["name"]
    target = _participant(spec, args.get("to"))["name"]
    label = _name(args.get("label"), "消息内容")
    kind = _msg_type(args.get("type"))
    if len(spec["messages"]) >= MAX_MESSAGES:
        raise OpError(f"消息已达上限 {MAX_MESSAGES} 条")
    at = _place(spec, args)
    spec["messages"].insert(at, {"from": source, "to": target, "label": label, "type": kind})
    where = f"第 {at + 1} 条" if at < len(spec["messages"]) - 1 else "末尾"
    return Applied({"from": source, "to": target, "label": label, "type": kind, **({"after": args["after"]} if args.get("after") else {})},
                   f"在{where}新增{_TYPE_ZH[kind]}消息「{source}」→「{target}」：{label}",
                   f"Add {kind} message “{source}” → “{target}”: {label}",
                   creates={f"m:{at + 1}:{label}"}, refs={f"p:{source}", f"p:{target}"})


def delete_message(spec: dict, args: dict) -> Applied:
    _canon(spec)
    index, message = _message(spec, {**args, "label": args.get("expect_label", args.get("label"))})
    spec["messages"].pop(index)
    return Applied({"index": index + 1, "expect_label": message["label"]},
                   f"删除第 {index + 1} 条消息「{message['label']}」",
                   f"Delete message {index + 1} “{message['label']}”")


def move_message(spec: dict, args: dict) -> Applied:
    _canon(spec)
    index, message = _message(spec, {**args, "label": args.get("expect_label")})
    to = args.get("to_index")
    if not isinstance(to, int) or isinstance(to, bool) or not 1 <= to <= len(spec["messages"]):
        raise OpError(f"to_index 须为 1 到 {len(spec['messages'])}")
    if to == index + 1:
        raise OpError("消息已经在这个位置")
    spec["messages"].pop(index)
    spec["messages"].insert(to - 1, message)
    return Applied({"index": index + 1, "to_index": to, "expect_label": message["label"]},
                   f"把消息「{message['label']}」从第 {index + 1} 条移到第 {to} 条",
                   f"Move message “{message['label']}” from {index + 1} to {to}")


def set_message(spec: dict, args: dict) -> Applied:
    _canon(spec)
    index, message = _message(spec, {**args, "label": args.get("expect_label")})
    changed = []
    if args.get("new_label") is not None:
        message["label"] = _name(args.get("new_label"), "消息内容")
        changed.append("内容")
    if args.get("type") is not None:
        message["type"] = _msg_type(args.get("type"))
        changed.append("类型")
    if args.get("from") is not None:
        message["from"] = _participant(spec, args.get("from"))["name"]
        changed.append("发送方")
    if args.get("to") is not None:
        message["to"] = _participant(spec, args.get("to"))["name"]
        changed.append("接收方")
    if not changed:
        raise OpError("请给出要改的内容、类型、发送方或接收方")
    return Applied({"index": index + 1, "expect_label": args.get("expect_label") or "",
                    **{k: args[k] for k in ("new_label", "type", "from", "to") if args.get(k) is not None}},
                   f"修改第 {index + 1} 条消息的{'、'.join(changed)}",
                   f"Edit message {index + 1}",
                   refs={f"p:{message['from']}", f"p:{message['to']}"})


def set_title(spec: dict, args: dict) -> Applied:
    title = _name(args.get("title"), "标题")
    spec["title"] = title
    return Applied({"title": title}, f"把标题改为「{title}」", f"Set title to “{title}”")


_P = {"type": "string", "description": "参与者名称"}
_INDEX = {"type": "integer", "description": "消息序号，从 1 开始，顺序与 inspect_draft 一致"}
_EXPECT = {"type": "string", "description": "该序号当前的消息内容，用来防止序号错位"}

OPS = {
    "add_participant": (add_participant, "新增一个参与者。新增后要给它至少一条消息。", {
        "name": _P, "kind": {"type": "string", "enum": list(PARTICIPANT_KINDS), "description": "actor 角色 / object 对象（默认）"},
    }, ["name"]),
    "delete_participant": (delete_participant, "删除一个参与者，同时删除与它相关的消息。", {"participant": _P}, ["participant"]),
    "rename_participant": (rename_participant, "修改参与者名称，相关消息会一起更新。", {
        "participant": _P, "name": {"type": "string"},
    }, ["participant", "name"]),
    "set_participant_kind": (set_participant_kind, "修改参与者类型。", {
        "participant": _P, "kind": {"type": "string", "enum": list(PARTICIPANT_KINDS)},
    }, ["participant", "kind"]),
    "add_message": (add_message, "新增一条消息。after 是插在哪一条之后；省略则加在末尾。", {
        "from": _P, "to": _P, "label": {"type": "string", "description": f"消息内容，最多 {MAX_LABEL} 字"},
        "type": {"type": "string", "enum": list(MESSAGE_TYPES), "description": "sync 同步（默认）/ async 异步 / return 返回"},
        "after": _INDEX,
    }, ["from", "to", "label"]),
    "delete_message": (delete_message, "按序号删除一条消息。", {"index": _INDEX, "expect_label": _EXPECT}, ["index"]),
    "move_message": (move_message, "把一条消息移到另一个序号。", {
        "index": _INDEX, "to_index": _INDEX, "expect_label": _EXPECT,
    }, ["index", "to_index"]),
    "set_message": (set_message, "修改一条消息的内容、类型、发送方或接收方。", {
        "index": _INDEX, "expect_label": _EXPECT, "new_label": {"type": "string"},
        "type": {"type": "string", "enum": list(MESSAGE_TYPES)}, "from": _P, "to": _P,
    }, ["index"]),
    "set_title": (set_title, "修改图的标题。", {"title": {"type": "string"}}, ["title"]),
}

RULES = f"""时序图规则：
- 至少 2 个参与者、1 条消息。参与者最多 {MAX_PARTICIPANTS} 个，消息最多 {MAX_MESSAGES} 条；名称和消息内容最多 {MAX_LABEL} 字。
- 参与者类型 actor（角色，画成小人）或 object（对象）。消息类型 sync（同步调用）、async（异步）、return（返回）。
- 每个参与者至少出现在一条消息里。
- 消息按从上到下的顺序编号，从 1 开始。改、删、移动消息前先 inspect_draft，并用 expect_label 写上该条当前内容。
- 新增参与者后必须给它消息，否则整图校验不过。"""


def inspect(spec: dict) -> dict:
    data = _canon(copy.deepcopy(spec))
    return {
        "title": data.get("title", ""),
        "participants": data["participants"],
        "messages": [{"index": i, **msg} for i, msg in enumerate(data["messages"], 1)],
    }


def validate(spec: dict) -> None:
    from er_generator import SpecError
    from sequence_generator import normalize_sequence_spec, validate_sequence_workflow

    data = _canon(copy.deepcopy(spec))
    names = [item["name"] for item in data["participants"]]
    if len(set(names)) != len(names):
        raise OpError("参与者名称不能重复")
    try:
        validate_sequence_workflow(normalize_sequence_spec(data))
    except SpecError as error:
        raise OpError(str(error)) from None
