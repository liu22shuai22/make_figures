"""Pure E-R edit operations. Specs follow toJsonSpec in frontend/src/spec.ts."""
from __future__ import annotations

import copy
import re

from er_web_spec import WEB_MAX_ENTITIES, WEB_MAX_RELATIONS

from .base import Applied, OpError, text

NAME_MAX, TITLE_MAX, MAX_ATTRS = 24, 80, 12
CARDS = ("1", "m", "n", "p")


def _name(value, what: str) -> str:
    out = text(value, NAME_MAX, what)
    if out.startswith("*"):
        raise OpError(f"{what}不能以 * 开头，主键请用 primary_key 指定")
    return out


def _canon(spec: dict) -> dict:
    """Rewrite every accepted input shape into one form: attrs as "*主键" strings, relations with entities/card lists."""
    entities = spec.get("entities")
    if not isinstance(entities, list):
        raise OpError("草稿缺少实体列表")
    for entity in entities:
        if not isinstance(entity, dict):
            raise OpError("实体格式无效")
        attrs = entity.get("attrs") or []
        if not isinstance(attrs, list):
            raise OpError(f"实体「{entity.get('name', '')}」的属性格式无效")
        out = []
        for attr in attrs:
            if isinstance(attr, dict):
                label, pk = str(attr.get("name", "")).strip(), bool(attr.get("pk"))
            else:
                raw = str(attr).strip()
                label, pk = raw.lstrip("*").strip(), raw.startswith("*")
            if label:
                out.append(("*" if pk else "") + label)
        entity["name"] = str(entity.get("name", "")).strip()
        entity["attrs"] = out
    relations = spec.setdefault("relations", [])
    if not isinstance(relations, list):
        raise OpError("草稿的联系列表格式无效")
    for relation in relations:
        if not isinstance(relation, dict):
            raise OpError("联系格式无效")
        names = relation.get("entities") or [relation.get("a"), relation.get("b")] + (
            [relation["c"]] if relation.get("c") else [])
        for key in ("a", "b", "c"):
            relation.pop(key, None)
        relation["entities"] = [str(item or "").strip() for item in names]
        card = relation.get("card")
        if card in (None, "", []):
            card = ["1", "n"] if len(names) == 2 else ["m", "n", "p"]
        if isinstance(card, str):
            card = [part for part in re.split(r"[:：\-—,，/\s]+", card.strip()) if part]
        if not isinstance(card, list):
            raise OpError(f"联系「{relation.get('name', '')}」的基数格式无效")
        relation["card"] = [str(c).strip().lower().replace("*", "n").replace("∞", "n") for c in card]
        relation["attrs"] = [label for label in (str(a).strip().lstrip("*").strip() for a in relation.get("attrs") or []) if label]
        relation["name"] = str(relation.get("name", "")).strip() or "关联"
    return spec


def _label(attr: str) -> str:
    return attr.lstrip("*")


def _entity(spec: dict, ref) -> dict:
    ref = str(ref or "").strip()
    for entity in spec["entities"]:
        if entity["name"] == ref:
            return entity
    raise OpError(f"找不到实体「{ref}」")


def _relation(spec: dict, ref, between=None) -> dict:
    ref = str(ref or "").strip()
    matches = [r for r in spec["relations"] if r["name"] == ref]
    if between:
        if not isinstance(between, list):
            raise OpError("between 必须是实体名称列表")
        wanted = sorted(str(item).strip() for item in between)
        matches = [r for r in matches if sorted(r["entities"]) == wanted]
    if len(matches) == 1:
        return matches[0]
    if matches:
        raise OpError(f"有多个名为「{ref}」的联系，请用 between 指明它连接的实体")
    raise OpError(f"找不到联系「{ref}」" + ("（连接 " + "、".join(map(str, between)) + "）" if between else ""))


def _entity_key(name: str) -> str:
    return f"entity:{name}"


def _relation_key(relation: dict) -> str:
    return f"relation:{relation['name']}|{'|'.join(sorted(relation['entities']))}"


def _owner(spec: dict, args: dict) -> tuple[dict, str, str, str]:
    """Resolve an attribute owner: (object, key, zh label, en label)."""
    if args.get("entity"):
        entity = _entity(spec, args["entity"])
        return entity, _entity_key(entity["name"]), f"实体「{entity['name']}」", f"entity “{entity['name']}”"
    if args.get("relation"):
        relation = _relation(spec, args["relation"], args.get("between"))
        return relation, _relation_key(relation), f"联系「{relation['name']}」", f"relation “{relation['name']}”"
    raise OpError("请用 entity 或 relation 指明属性属于哪个对象")


def _cards(value, count: int) -> list[str]:
    if not isinstance(value, list) or len(value) != count:
        raise OpError(f"基数必须是 {count} 个，与联系的实体一一对应")
    out = [str(item).strip().lower() for item in value]
    if any(card not in CARDS for card in out):
        raise OpError("基数只能是 1、m、n 或 p")
    return out


def add_entity(spec: dict, args: dict) -> Applied:
    _canon(spec)
    name = _name(args.get("name"), "实体名称")
    if any(entity["name"] == name for entity in spec["entities"]):
        raise OpError(f"已有实体「{name}」")
    if len(spec["entities"]) >= WEB_MAX_ENTITIES:
        raise OpError(f"实体已达上限 {WEB_MAX_ENTITIES} 个")
    key = _name(args.get("primary_key"), "主键名称")
    others = args.get("attributes") or []
    if not isinstance(others, list):
        raise OpError("attributes 必须是属性名称列表")
    attrs = [key] + [_name(item, "属性名称") for item in others]
    if len(set(attrs)) != len(attrs):
        raise OpError("属性名称不能重复")
    if len(attrs) > MAX_ATTRS:
        raise OpError(f"每个实体最多 {MAX_ATTRS} 个属性（含主键）")
    spec["entities"].append({"name": name, "attrs": ["*" + key, *attrs[1:]]})
    rest_zh = f"，属性 {'、'.join(attrs[1:])}" if len(attrs) > 1 else ""
    rest_en = f"; attributes {', '.join(attrs[1:])}" if len(attrs) > 1 else ""
    return Applied({"name": name, "primary_key": key, "attributes": attrs[1:]},
                   f"新增实体「{name}」（主键 {key}{rest_zh}）",
                   f"Add entity “{name}” (key {key}{rest_en})", creates={_entity_key(name)})


def delete_entity(spec: dict, args: dict) -> Applied:
    _canon(spec)
    entity = _entity(spec, args.get("entity"))
    gone = [r for r in spec["relations"] if entity["name"] in r["entities"]]
    spec["entities"] = [item for item in spec["entities"] if item is not entity]
    spec["relations"] = [r for r in spec["relations"] if r not in gone]
    names = "、".join(f"「{r['name']}」" for r in gone)
    return Applied({"entity": entity["name"]},
                   f"删除实体「{entity['name']}」" + (f"及联系{names}" if gone else ""),
                   f"Delete entity “{entity['name']}”" + (f" and {len(gone)} relation(s)" if gone else ""),
                   refs={_entity_key(entity["name"]), *map(_relation_key, gone)})


def rename_entity(spec: dict, args: dict) -> Applied:
    _canon(spec)
    entity = _entity(spec, args.get("entity"))
    name = _name(args.get("name"), "实体名称")
    if name == entity["name"]:
        raise OpError("新名称与原名称相同")
    if any(item["name"] == name for item in spec["entities"]):
        raise OpError(f"已有实体「{name}」")
    old = entity["name"]
    touched = [r for r in spec["relations"] if old in r["entities"]]
    before = {_relation_key(r) for r in touched}
    entity["name"] = name
    for relation in touched:
        relation["entities"] = [name if item == old else item for item in relation["entities"]]
    return Applied({"entity": old, "name": name}, f"把实体「{old}」改名为「{name}」",
                   f"Rename entity “{old}” to “{name}”",
                   creates={_entity_key(name), *map(_relation_key, touched)}, refs={_entity_key(old), *before})


def add_attribute(spec: dict, args: dict) -> Applied:
    _canon(spec)
    owner, key, zh, en = _owner(spec, args)
    name = _name(args.get("name"), "属性名称")
    if name in map(_label, owner["attrs"]):
        raise OpError(f"{zh}已有属性「{name}」")
    if len(owner["attrs"]) >= MAX_ATTRS:
        raise OpError(f"{zh}已有 {MAX_ATTRS} 个属性，到上限了")
    owner["attrs"].append(name)
    out = {k: args[k] for k in ("entity", "relation", "between") if args.get(k)}
    return Applied({**out, "name": name}, f"给{zh}添加属性「{name}」", f"Add attribute “{name}” to {en}",
                   creates={f"attr:{key}/{name}"}, refs={key})


def delete_attribute(spec: dict, args: dict) -> Applied:
    _canon(spec)
    owner, key, zh, en = _owner(spec, args)
    name = str(args.get("name") or "").strip()
    found = next((attr for attr in owner["attrs"] if _label(attr) == name), None)
    if found is None:
        raise OpError(f"{zh}没有属性「{name}」")
    if found.startswith("*") and sum(attr.startswith("*") for attr in owner["attrs"]) == 1:
        raise OpError("不能删除唯一的主键，请先用 set_primary_key 换一个主键")
    owner["attrs"].remove(found)
    out = {k: args[k] for k in ("entity", "relation", "between") if args.get(k)}
    return Applied({**out, "name": name}, f"删除{zh}的属性「{name}」", f"Delete attribute “{name}” from {en}",
                   refs={key, f"attr:{key}/{name}"})


def rename_attribute(spec: dict, args: dict) -> Applied:
    _canon(spec)
    owner, key, zh, en = _owner(spec, args)
    old = str(args.get("name") or "").strip()
    new = _name(args.get("new_name"), "属性名称")
    index = next((i for i, attr in enumerate(owner["attrs"]) if _label(attr) == old), None)
    if index is None:
        raise OpError(f"{zh}没有属性「{old}」")
    if new == old:
        raise OpError("新名称与原名称相同")
    if new in map(_label, owner["attrs"]):
        raise OpError(f"{zh}已有属性「{new}」")
    owner["attrs"][index] = ("*" if owner["attrs"][index].startswith("*") else "") + new
    out = {k: args[k] for k in ("entity", "relation", "between") if args.get(k)}
    return Applied({**out, "name": old, "new_name": new}, f"把{zh}的属性「{old}」改名为「{new}」",
                   f"Rename attribute “{old}” of {en} to “{new}”",
                   creates={f"attr:{key}/{new}"}, refs={key, f"attr:{key}/{old}"})


def set_primary_key(spec: dict, args: dict) -> Applied:
    _canon(spec)
    entity = _entity(spec, args.get("entity"))
    name = str(args.get("attribute") or "").strip()
    labels = [_label(attr) for attr in entity["attrs"]]
    if name not in labels:
        raise OpError(f"实体「{entity['name']}」没有属性「{name}」")
    if [attr for attr in entity["attrs"] if attr.startswith("*")] == ["*" + name]:
        raise OpError(f"「{name}」已经是主键")
    entity["attrs"] = ["*" + name] + [label for label in labels if label != name]
    key = _entity_key(entity["name"])
    return Applied({"entity": entity["name"], "attribute": name},
                   f"把「{name}」设为实体「{entity['name']}」的主键",
                   f"Make “{name}” the key of entity “{entity['name']}”", refs={key, f"attr:{key}/{name}"})


def add_relation(spec: dict, args: dict) -> Applied:
    _canon(spec)
    name = _name(args.get("name"), "联系名称")
    ends = args.get("entities")
    if not isinstance(ends, list) or len(ends) not in (2, 3):
        raise OpError("联系必须连接 2 个（或 3 个）实体")
    ends = [_entity(spec, item)["name"] for item in ends]
    if len(ends) == 3 and len(set(ends)) < 3:
        raise OpError("三元联系的三个实体必须互不相同")
    card = _cards(args["card"], len(ends)) if args.get("card") else (["1", "n"] if len(ends) == 2 else ["m", "n", "p"])
    attrs = args.get("attributes") or []
    if not isinstance(attrs, list):
        raise OpError("attributes 必须是属性名称列表")
    attrs = [_name(item, "属性名称") for item in attrs]
    if len(set(attrs)) != len(attrs) or len(attrs) > MAX_ATTRS:
        raise OpError(f"联系属性不能重复，最多 {MAX_ATTRS} 个")
    if len(spec["relations"]) >= WEB_MAX_RELATIONS:
        raise OpError(f"联系已达上限 {WEB_MAX_RELATIONS} 条")
    relation = {"name": name, "entities": ends, "card": card, "attrs": attrs}
    if any(_relation_key(r) == _relation_key(relation) for r in spec["relations"]):
        raise OpError(f"这些实体之间已有名为「{name}」的联系")
    spec["relations"].append(relation)
    pairs = "、".join(f"{e}({c})" for e, c in zip(ends, card))
    return Applied({"name": name, "entities": ends, "card": card, "attributes": attrs},
                   f"新增联系「{name}」：{pairs}" + (f"，属性 {'、'.join(attrs)}" if attrs else ""),
                   f"Add relation “{name}”: {', '.join(f'{e} ({c})' for e, c in zip(ends, card))}",
                   creates={_relation_key(relation)}, refs={_entity_key(e) for e in ends})


def delete_relation(spec: dict, args: dict) -> Applied:
    _canon(spec)
    relation = _relation(spec, args.get("relation"), args.get("between"))
    spec["relations"] = [r for r in spec["relations"] if r is not relation]
    return Applied({"relation": relation["name"], "between": relation["entities"]},
                   f"删除联系「{relation['name']}」（{'、'.join(relation['entities'])}）",
                   f"Delete relation “{relation['name']}”", refs={_relation_key(relation)})


def rename_relation(spec: dict, args: dict) -> Applied:
    _canon(spec)
    relation = _relation(spec, args.get("relation"), args.get("between"))
    name = _name(args.get("name"), "联系名称")
    if name == relation["name"]:
        raise OpError("新名称与原名称相同")
    before, old = _relation_key(relation), relation["name"]
    relation["name"] = name
    if sum(_relation_key(r) == _relation_key(relation) for r in spec["relations"]) > 1:
        relation["name"] = old
        raise OpError(f"这些实体之间已有名为「{name}」的联系")
    return Applied({"relation": old, "between": relation["entities"], "name": name},
                   f"把联系「{old}」改名为「{name}」", f"Rename relation “{old}” to “{name}”",
                   creates={_relation_key(relation)}, refs={before})


def set_cardinality(spec: dict, args: dict) -> Applied:
    _canon(spec)
    relation = _relation(spec, args.get("relation"), args.get("between"))
    card = _cards(args.get("card"), len(relation["entities"]))
    if card == relation["card"]:
        raise OpError("基数没有变化")
    old, relation["card"] = relation["card"], card
    pairs = lambda cards: "、".join(f"{e}({c})" for e, c in zip(relation["entities"], cards))  # noqa: E731
    return Applied({"relation": relation["name"], "between": relation["entities"], "card": card},
                   f"把联系「{relation['name']}」的基数从 {pairs(old)} 改为 {pairs(card)}",
                   f"Change cardinality of “{relation['name']}” to {':'.join(card)}",
                   refs={_relation_key(relation)})


def set_title(spec: dict, args: dict) -> Applied:
    title = text(args.get("title"), TITLE_MAX, "标题")
    spec["title"] = title
    return Applied({"title": title}, f"把标题改为「{title}」", f"Set title to “{title}”")


_ENTITY = {"type": "string", "description": "实体名称"}
_RELATION = {"type": "string", "description": "联系名称"}
_BETWEEN = {"type": "array", "items": {"type": "string"},
            "description": "可选：联系连接的实体名称；只在有同名联系时用来区分"}
_CARD = {"type": "array", "items": {"type": "string", "enum": list(CARDS)},
         "description": "与联系的实体顺序一一对应的基数"}
_NAMES = {"type": "array", "items": {"type": "string"}}
_OWNER = {"entity": {**_ENTITY, "description": "属性所属实体（与 relation 二选一）"},
          "relation": {**_RELATION, "description": "属性所属联系（与 entity 二选一）"}, "between": _BETWEEN}

OPS = {
    "add_entity": (add_entity, "新增一个实体，同时给出主键和其他属性。", {
        "name": _ENTITY, "primary_key": {"type": "string", "description": "主键属性名"},
        "attributes": {**_NAMES, "description": "除主键外的属性名"},
    }, ["name", "primary_key"]),
    "delete_entity": (delete_entity, "删除一个实体，同时删除连接它的所有联系。", {"entity": _ENTITY}, ["entity"]),
    "rename_entity": (rename_entity, "修改实体名称，联系里的引用会一起更新。", {
        "entity": _ENTITY, "name": {"type": "string", "description": f"新名称，最多 {NAME_MAX} 字"},
    }, ["entity", "name"]),
    "add_attribute": (add_attribute, "给实体或联系添加一个普通属性；要换主键，先添加再用 set_primary_key。", {
        **_OWNER, "name": {"type": "string", "description": "属性名"},
    }, ["name"]),
    "delete_attribute": (delete_attribute, "删除实体或联系的一个属性（不能删唯一的主键）。", {
        **_OWNER, "name": {"type": "string"},
    }, ["name"]),
    "rename_attribute": (rename_attribute, "修改实体或联系的属性名。", {
        **_OWNER, "name": {"type": "string", "description": "原属性名"}, "new_name": {"type": "string"},
    }, ["name", "new_name"]),
    "set_primary_key": (set_primary_key, "把实体的一个已有属性设为它唯一的主键。", {
        "entity": _ENTITY, "attribute": {"type": "string"},
    }, ["entity", "attribute"]),
    "add_relation": (add_relation, "新增一个联系。", {
        "name": _RELATION, "entities": {**_NAMES, "description": "2 个实体（相同即自联系）或 3 个不同实体"},
        "card": _CARD, "attributes": {**_NAMES, "description": "联系自身的属性，如成绩、借阅日期"},
    }, ["name", "entities", "card"]),
    "delete_relation": (delete_relation, "删除一个联系。", {"relation": _RELATION, "between": _BETWEEN}, ["relation"]),
    "rename_relation": (rename_relation, "修改联系名称。", {
        "relation": _RELATION, "between": _BETWEEN, "name": {"type": "string"},
    }, ["relation", "name"]),
    "set_cardinality": (set_cardinality, "修改联系的基数。", {
        "relation": _RELATION, "between": _BETWEEN, "card": _CARD,
    }, ["relation", "card"]),
    "set_title": (set_title, "修改图的标题。", {"title": {"type": "string"}}, ["title"]),
}

RULES = f"""E-R 图规则：
- 实体名称唯一；每个实体有且只有一个主键；实体和联系各最多 {MAX_ATTRS} 个属性（含主键）；名称最多 {NAME_MAX} 字。
- 联系连接 2 个实体（两端相同即自联系）或 3 个不同实体；card 与 entities 一一对应，取值 1 / m / n / p：一对多 ["1","n"]，多对多 ["m","n"]，一对一 ["1","1"]。
- 最多 {WEB_MAX_ENTITIES} 个实体、{WEB_MAX_RELATIONS} 条联系。
- 不要把外键写成实体属性，实体之间的关系用联系表达；描述一次联系的属性（如成绩、借阅日期）放在联系上。
- 有同名联系时，用 between 写明它连接的实体。"""


def inspect(spec: dict) -> dict:
    data = _canon(copy.deepcopy(spec))
    return {
        "title": data.get("title", ""),
        "entities": [{"name": e["name"], "primary_key": [_label(a) for a in e["attrs"] if a.startswith("*")],
                      "attributes": [a for a in e["attrs"] if not a.startswith("*")]} for e in data["entities"]],
        "relations": [{"name": r["name"], "entities": r["entities"], "card": r["card"], "attributes": r["attrs"]}
                      for r in data["relations"]],
    }


def validate(spec: dict) -> None:
    from er_generator import SpecError, normalize_spec
    from er_web_spec import validate_web_spec

    data = _canon(copy.deepcopy(spec))
    for entity in data["entities"]:
        if not any(attr.startswith("*") for attr in entity["attrs"]):
            raise OpError(f"实体「{entity['name']}」缺少主键")
    try:
        validate_web_spec(normalize_spec(data, report_isolated=False))
    except SpecError as error:
        raise OpError(str(error)) from None
