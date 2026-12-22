"""Pure use-case diagram edit operations. Specs follow toUseCaseJson in frontend/src/usecaseSpec.ts."""
from __future__ import annotations

import copy

from usecase_generator import MAX_ACTORS, MAX_DEPS, MAX_LABEL, MAX_LINKS, MAX_USE_CASES

from .base import Applied, OpError, text

DEP_KINDS = ("include", "extend", "generalize")
_DEP_ALIAS = {
    "include": "include", "包含": "include",
    "extend": "extend", "扩展": "extend",
    "generalize": "generalize", "generalization": "generalize", "泛化": "generalize",
}
_DEP_ZH = {"include": "包含", "extend": "扩展", "generalize": "泛化"}
ACTOR_KINDS = ("primary", "secondary")
_ACTOR_ZH = {"primary": "主要", "secondary": "辅助"}


def _name(value, what: str) -> str:
    return text(value, MAX_LABEL, what)


def _canon(spec: dict) -> dict:
    actors = spec.get("actors")
    cases = spec.get("useCases", spec.get("use_cases"))
    if not isinstance(actors, list) or not isinstance(cases, list):
        raise OpError("草稿缺少参与者或用例列表")
    spec.pop("use_cases", None)
    spec["actors"] = [
        {"name": str(item.get("name", "") if isinstance(item, dict) else item).strip(),
         "kind": "secondary" if isinstance(item, dict) and str(item.get("kind", "")).lower() in {"secondary", "次", "次要"} else "primary"}
        for item in actors
    ]
    spec["useCases"] = [{"name": str(item.get("name", "") if isinstance(item, dict) else item).strip()} for item in cases]
    links = spec.setdefault("links", [])
    deps = spec.setdefault("dependencies", [])
    if not isinstance(links, list) or not isinstance(deps, list):
        raise OpError("草稿的关联或依赖格式无效")
    spec["links"] = [{"actor": str(item.get("actor", "")).strip(), "useCase": str(item.get("useCase", item.get("use_case", ""))).strip()}
                     for item in links if isinstance(item, dict)]
    spec["dependencies"] = [{"kind": str(item.get("kind", "")).strip(), "from": str(item.get("from", "")).strip(),
                             "to": str(item.get("to", "")).strip()} for item in deps if isinstance(item, dict)]
    spec["kind"] = "usecase"
    return spec


def _actor(spec: dict, ref) -> dict:
    ref = str(ref or "").strip()
    for actor in spec["actors"]:
        if actor["name"] == ref:
            return actor
    raise OpError(f"找不到参与者「{ref}」")


def _case(spec: dict, ref) -> dict:
    ref = str(ref or "").strip()
    for case in spec["useCases"]:
        if case["name"] == ref:
            return case
    raise OpError(f"找不到用例「{ref}」")


def _free(spec: dict, name: str) -> None:
    if any(item["name"] == name for item in spec["actors"] + spec["useCases"]):
        raise OpError(f"名称「{name}」已被参与者或用例使用")


def _actor_kind(value) -> str:
    raw = str(value or "primary").strip().lower()
    kind = {"primary": "primary", "主要": "primary", "secondary": "secondary", "辅助": "secondary", "次要": "secondary"}.get(raw)
    if kind is None:
        raise OpError("参与者类型只能是 primary（主要）或 secondary（辅助）")
    return kind


def _dep_kind(value) -> str:
    kind = _DEP_ALIAS.get(str(value or "").strip().lower())
    if kind is None:
        raise OpError("依赖类型只能是 include（包含）、extend（扩展）或 generalize（泛化）")
    return kind


def add_actor(spec: dict, args: dict) -> Applied:
    _canon(spec)
    name = _name(args.get("name"), "参与者名称")
    kind = _actor_kind(args.get("kind"))
    _free(spec, name)
    if len(spec["actors"]) >= MAX_ACTORS:
        raise OpError(f"参与者已达上限 {MAX_ACTORS} 个")
    spec["actors"].append({"name": name, "kind": kind})
    return Applied({"name": name, "kind": kind}, f"新增{_ACTOR_ZH[kind]}参与者「{name}」",
                   f"Add {kind} actor “{name}”", creates={f"actor:{name}"})


def add_usecase(spec: dict, args: dict) -> Applied:
    _canon(spec)
    name = _name(args.get("name"), "用例名称")
    _free(spec, name)
    if len(spec["useCases"]) >= MAX_USE_CASES:
        raise OpError(f"用例已达上限 {MAX_USE_CASES} 个")
    spec["useCases"].append({"name": name})
    return Applied({"name": name}, f"新增用例「{name}」", f"Add use case “{name}”", creates={f"case:{name}"})


def delete_node(spec: dict, args: dict) -> Applied:
    _canon(spec)
    name = str(args.get("node") or "").strip()
    actor = next((item for item in spec["actors"] if item["name"] == name), None)
    case = next((item for item in spec["useCases"] if item["name"] == name), None)
    if actor is None and case is None:
        raise OpError(f"找不到参与者或用例「{name}」")
    if actor is not None:
        links = [link for link in spec["links"] if link["actor"] == name]
        spec["actors"].remove(actor)
        spec["links"] = [link for link in spec["links"] if link["actor"] != name]
        refs = {f"actor:{name}", *(f"link:{name}>{link['useCase']}" for link in links)}
        return Applied({"node": name}, f"删除参与者「{name}」及其 {len(links)} 条关联",
                       f"Delete actor “{name}” and {len(links)} association(s)", refs=refs)
    links = [link for link in spec["links"] if link["useCase"] == name]
    deps = [dep for dep in spec["dependencies"] if name in (dep["from"], dep["to"])]
    spec["useCases"].remove(case)
    spec["links"] = [link for link in spec["links"] if link["useCase"] != name]
    spec["dependencies"] = [dep for dep in spec["dependencies"] if name not in (dep["from"], dep["to"])]
    refs = {f"case:{name}", *(f"link:{link['actor']}>{name}" for link in links),
            *(f"dep:{dep['kind']}:{dep['from']}>{dep['to']}" for dep in deps)}
    return Applied({"node": name}, f"删除用例「{name}」及其关联和依赖", f"Delete use case “{name}”", refs=refs)


def rename(spec: dict, args: dict) -> Applied:
    _canon(spec)
    old = str(args.get("node") or "").strip()
    name = _name(args.get("name"), "新名称")
    if name == old:
        raise OpError("新名称与原名称相同")
    _free(spec, name)
    actor = next((item for item in spec["actors"] if item["name"] == old), None)
    case = next((item for item in spec["useCases"] if item["name"] == old), None)
    if actor is None and case is None:
        raise OpError(f"找不到参与者或用例「{old}」")
    creates, refs = set(), set()
    if actor is not None:
        actor["name"] = name
        creates.add(f"actor:{name}")
        refs.add(f"actor:{old}")
        for link in spec["links"]:
            if link["actor"] == old:
                refs.add(f"link:{old}>{link['useCase']}")
                link["actor"] = name
                creates.add(f"link:{name}>{link['useCase']}")
        what = "参与者"
    else:
        case["name"] = name
        creates.add(f"case:{name}")
        refs.add(f"case:{old}")
        for link in spec["links"]:
            if link["useCase"] == old:
                refs.add(f"link:{link['actor']}>{old}")
                link["useCase"] = name
                creates.add(f"link:{link['actor']}>{name}")
        for dep in spec["dependencies"]:
            if old in (dep["from"], dep["to"]):
                refs.add(f"dep:{dep['kind']}:{dep['from']}>{dep['to']}")
                dep["from"] = name if dep["from"] == old else dep["from"]
                dep["to"] = name if dep["to"] == old else dep["to"]
                creates.add(f"dep:{dep['kind']}:{dep['from']}>{dep['to']}")
        what = "用例"
    return Applied({"node": old, "name": name}, f"把{what}「{old}」改名为「{name}」",
                   f"Rename {what} “{old}” to “{name}”", creates=creates, refs=refs)


def set_actor_kind(spec: dict, args: dict) -> Applied:
    _canon(spec)
    actor = _actor(spec, args.get("actor"))
    kind = _actor_kind(args.get("kind"))
    if actor["kind"] == kind:
        raise OpError("参与者已经是这个类型")
    actor["kind"] = kind
    return Applied({"actor": actor["name"], "kind": kind},
                   f"把参与者「{actor['name']}」改为{_ACTOR_ZH[kind]}参与者",
                   f"Make actor “{actor['name']}” {kind}", refs={f"actor:{actor['name']}"})


def link(spec: dict, args: dict) -> Applied:
    _canon(spec)
    actor, case = _actor(spec, args.get("actor"))["name"], _case(spec, args.get("useCase"))["name"]
    if any(item["actor"] == actor and item["useCase"] == case for item in spec["links"]):
        raise OpError(f"「{actor}」与「{case}」已有关联")
    if len(spec["links"]) >= MAX_LINKS:
        raise OpError(f"关联已达上限 {MAX_LINKS} 条")
    spec["links"].append({"actor": actor, "useCase": case})
    return Applied({"actor": actor, "useCase": case}, f"关联「{actor}」与「{case}」",
                   f"Link “{actor}” to “{case}”", creates={f"link:{actor}>{case}"},
                   refs={f"actor:{actor}", f"case:{case}"})


def unlink(spec: dict, args: dict) -> Applied:
    _canon(spec)
    actor, case = _actor(spec, args.get("actor"))["name"], _case(spec, args.get("useCase"))["name"]
    found = next((item for item in spec["links"] if item["actor"] == actor and item["useCase"] == case), None)
    if found is None:
        raise OpError(f"「{actor}」与「{case}」没有关联")
    spec["links"].remove(found)
    return Applied({"actor": actor, "useCase": case}, f"取消「{actor}」与「{case}」的关联",
                   f"Unlink “{actor}” from “{case}”", refs={f"link:{actor}>{case}"})


def add_dependency(spec: dict, args: dict) -> Applied:
    _canon(spec)
    kind = _dep_kind(args.get("kind"))
    source, target = _case(spec, args.get("from"))["name"], _case(spec, args.get("to"))["name"]
    if source == target:
        raise OpError("依赖不能指向同一个用例")
    if any(dep["kind"] == kind and dep["from"] == source and dep["to"] == target for dep in spec["dependencies"]):
        raise OpError("这条依赖已经存在")
    if len(spec["dependencies"]) >= MAX_DEPS:
        raise OpError(f"依赖已达上限 {MAX_DEPS} 条")
    spec["dependencies"].append({"kind": kind, "from": source, "to": target})
    hint_zh = "（基础用例 → 被包含的用例）" if kind == "include" else "（扩展用例 → 基础用例）" if kind == "extend" else "（子用例 → 父用例）"
    return Applied({"kind": kind, "from": source, "to": target},
                   f"新增{_DEP_ZH[kind]}：「{source}」→「{target}」",
                   f"Add {kind}: “{source}” → “{target}” {hint_zh}",
                   creates={f"dep:{kind}:{source}>{target}"}, refs={f"case:{source}", f"case:{target}"})


def delete_dependency(spec: dict, args: dict) -> Applied:
    _canon(spec)
    source, target = str(args.get("from") or "").strip(), str(args.get("to") or "").strip()
    kind = _dep_kind(args["kind"]) if args.get("kind") else None
    matches = [dep for dep in spec["dependencies"] if dep["from"] == source and dep["to"] == target
               and (kind is None or dep["kind"] == kind)]
    if not matches:
        raise OpError(f"找不到「{source}」→「{target}」的依赖")
    if len(matches) > 1:
        raise OpError("这两个用例之间有多条依赖，请用 kind 指明类型")
    dep = matches[0]
    spec["dependencies"].remove(dep)
    return Applied({"from": source, "to": target, "kind": dep["kind"]},
                   f"删除{_DEP_ZH.get(dep['kind'], dep['kind'])}：「{source}」→「{target}」",
                   f"Delete {dep['kind']}: “{source}” → “{target}”",
                   refs={f"dep:{dep['kind']}:{source}>{target}"})


def set_system(spec: dict, args: dict) -> Applied:
    _canon(spec)
    name = _name(args.get("name"), "系统边界名")
    spec["system"] = name
    return Applied({"name": name}, f"把系统边界名改为「{name}」", f"Set system boundary to “{name}”")


def set_title(spec: dict, args: dict) -> Applied:
    title = _name(args.get("title"), "标题")
    spec["title"] = title
    return Applied({"title": title}, f"把标题改为「{title}」", f"Set title to “{title}”")


_NODE = {"type": "string", "description": "参与者或用例的名称"}
_CASE = {"type": "string", "description": "用例名称"}
_ACTOR = {"type": "string", "description": "参与者名称"}
_KIND = {"type": "string", "enum": list(DEP_KINDS), "description": "include 包含 / extend 扩展 / generalize 泛化"}

OPS = {
    "add_actor": (add_actor, "新增一个参与者。新增后要用 link 把它关联到至少一个用例。", {
        "name": _ACTOR, "kind": {"type": "string", "enum": list(ACTOR_KINDS), "description": "primary 主要（默认）/ secondary 辅助"},
    }, ["name"]),
    "add_usecase": (add_usecase, "新增一个用例。新增后要把它连进业务：关联参与者，或用依赖连到已关联的用例。", {"name": _CASE}, ["name"]),
    "delete_node": (delete_node, "删除一个参与者或用例，同时删除它的关联和依赖。", {"node": _NODE}, ["node"]),
    "rename": (rename, "修改参与者或用例的名称，关联和依赖会一起更新。", {
        "node": _NODE, "name": {"type": "string", "description": f"新名称，最多 {MAX_LABEL} 字"},
    }, ["node", "name"]),
    "set_actor_kind": (set_actor_kind, "修改参与者类型。", {
        "actor": _ACTOR, "kind": {"type": "string", "enum": list(ACTOR_KINDS)},
    }, ["actor", "kind"]),
    "link": (link, "把参与者关联到用例。", {"actor": _ACTOR, "useCase": _CASE}, ["actor", "useCase"]),
    "unlink": (unlink, "取消参与者与用例的关联。", {"actor": _ACTOR, "useCase": _CASE}, ["actor", "useCase"]),
    "add_dependency": (add_dependency, "新增用例之间的依赖。include：from 是基础用例，to 是被包含的用例；extend：from 是扩展用例，to 是基础用例；generalize：from 是子用例，to 是父用例。", {
        "kind": _KIND, "from": _CASE, "to": _CASE,
    }, ["kind", "from", "to"]),
    "delete_dependency": (delete_dependency, "删除用例之间的依赖。", {
        "from": _CASE, "to": _CASE, "kind": _KIND,
    }, ["from", "to"]),
    "set_system": (set_system, "修改系统边界名称。", {"name": {"type": "string"}}, ["name"]),
    "set_title": (set_title, "修改图的标题。", {"title": {"type": "string"}}, ["title"]),
}

RULES = f"""用例图规则：
- 参与者和用例的名称互不重复，最多 {MAX_LABEL} 字；参与者最多 {MAX_ACTORS} 个，用例最多 {MAX_USE_CASES} 个，关联最多 {MAX_LINKS} 条，依赖最多 {MAX_DEPS} 条。
- 至少 1 个参与者、1 个用例、1 条关联。每个参与者至少关联一个用例；每个用例要么直接关联参与者，要么通过依赖连到这样的用例。
- 依赖只能在用例之间，不能连参与者；同一类型的依赖不能成环。
- include：基础用例 → 被包含的用例。extend：扩展用例 → 基础用例。generalize：子用例 → 父用例。
- 新增参与者或用例后，记得用 link 或 add_dependency 把它连进图里，否则整图校验不过。"""


def inspect(spec: dict) -> dict:
    data = _canon(copy.deepcopy(spec))
    return {"title": data.get("title", ""), "system": data.get("system", ""),
            "actors": data["actors"], "useCases": [case["name"] for case in data["useCases"]],
            "links": data["links"], "dependencies": data["dependencies"]}


def validate(spec: dict) -> None:
    from er_generator import SpecError
    from usecase_generator import normalize_usecase_spec, validate_usecase_workflow

    data = _canon(copy.deepcopy(spec))
    names = [item["name"] for item in data["actors"] + data["useCases"]]
    if len(set(names)) != len(names):
        raise OpError("参与者和用例的名称不能重复")
    try:
        validate_usecase_workflow(normalize_usecase_spec(data))
    except SpecError as error:
        raise OpError(str(error)) from None
