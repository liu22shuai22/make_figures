"""Resolve one edit onto ops and return a changeset for confirmation."""
from __future__ import annotations

import copy

from .. import ops
from ..locale_util import copy as locale_copy
from ..types import TurnMessage, TurnResult

CONFIRM = (
    "请在下方逐条勾选要应用的改动，确认后才会写入草稿。",
    "Tick the edits to apply below; nothing changes until you confirm.",
    "適用する変更を下で選んで確定してください。",
)
CHOOSE = (
    "找到了多个目标，请先选择。",
    "Several targets match. Choose one first.",
    "対象が複数あります。先に選んでください。",
)


def changeset_action(kind: str, original: dict, working: dict, records) -> dict:
    return {
        "type": "changeset",
        "diagram_kind": kind,
        "base_version": ops.draft_version(original),
        "ops": ops.changeset(records),
        "spec": working,
    }


def try_ops(kind: str, spec: dict, steps: list[tuple[str, dict]]):
    working = copy.deepcopy(spec)
    records = []
    try:
        for name, args in steps:
            records.append((name, ops.apply(kind, working, name, args)))
        ops.module(kind).validate(working)
    except ops.OpError as error:
        return None, str(error)
    return (records, working), ""


def propose_ops(ctx, tool: str, candidates: list[list[tuple[str, dict]]], *, empty: tuple[str, str, str]) -> TurnResult:
    kind = ctx.diagram_kind
    spec = ctx.spec if isinstance(ctx.spec, dict) else {}
    valid, last_error = [], ""
    for steps in candidates:
        got, error = try_ops(kind, spec, steps)
        if got:
            valid.append(got)
        elif error:
            last_error = error

    def result(text, actions=None):
        return TurnResult(
            "product_tool",
            [TurnMessage("bot", text)],
            actions=actions or [],
            trace={"tool": tool, "ops": len(valid)},
        )

    if not valid:
        zh, en, ja = empty
        return result(locale_copy(ctx.locale, last_error or zh, last_error or en, ja=last_error or ja))
    actions = [changeset_action(kind, spec, working, records) for records, working in valid]
    if len(actions) == 1:
        return result(locale_copy(ctx.locale, *CONFIRM[:2], ja=CONFIRM[2]), actions)
    return result(
        locale_copy(ctx.locale, *CHOOSE[:2], ja=CHOOSE[2]),
        [{"type": "edit_choices", "diagram_kind": kind, "choices": actions}],
    )


def _relation(spec: dict, index: int) -> dict:
    relation = spec["relations"][index]
    ends = relation.get("entities") or [relation.get("a"), relation.get("b")] + (
        [relation["c"]] if relation.get("c") else [])
    return {**relation, "entities": [str(item or "").strip() for item in ends]}


def _owner_args(spec: dict, group: str, index: int) -> dict:
    if group == "entity":
        return {"entity": spec["entities"][index]["name"]}
    relation = _relation(spec, index)
    return {"relation": relation["name"], "between": relation["entities"]}


def rename_steps(kind: str, spec: dict, choice: dict) -> list[tuple[str, dict]]:
    target, new = choice["target"], choice["newName"]
    if kind == "sequence":
        group, index = target.split(":")
        index = int(index)
        if group == "participant":
            return [("rename_participant", {"participant": choice["oldName"], "name": new})]
        message = spec["messages"][index]
        return [("set_message", {"index": index + 1, "expect_label": message.get("label", ""), "new_label": new})]
    if kind == "usecase":
        return [("rename", {"node": choice["oldName"], "name": new})]
    if ":attr:" in target:
        group, index, _, _ai = target.split(":")
        return [("rename_attribute", {**_owner_args(spec, group, int(index)),
                                      "name": choice["oldName"], "new_name": new})]
    group, index = target.split(":")
    if group == "entity":
        return [("rename_entity", {"entity": choice["oldName"], "name": new})]
    relation = _relation(spec, int(index))
    return [("rename_relation", {"relation": relation["name"], "between": relation["entities"], "name": new})]


def add_attribute_steps(spec: dict, choice: dict) -> list[tuple[str, dict]]:
    group, index = choice["target"].split(":")
    owner = _owner_args(spec, group, int(index))
    steps = [("add_attribute", {**owner, "name": choice["newName"]})]
    if choice.get("pk") and group == "entity":
        steps.append(("set_primary_key", {"entity": owner["entity"], "attribute": choice["newName"]}))
    return steps


def delete_attribute_steps(spec: dict, choice: dict) -> list[tuple[str, dict]]:
    group, index, _, _ai = choice["target"].split(":")
    return [("delete_attribute", {**_owner_args(spec, group, int(index)), "name": choice["oldName"]})]


def cardinality_steps(spec: dict, choice: dict) -> list[tuple[str, dict]]:
    relation = _relation(spec, int(choice["relationIndex"]))
    raw = relation.get("card") or relation.get("cards") or relation.get("cardinalities") or []
    card = [part for part in str(raw).replace(":", " ").split() if part] if isinstance(raw, str) else list(raw)
    while len(card) < len(relation["entities"]):
        card.append("n")
    card[int(choice["endpointIndex"])] = choice["card"]
    return [("set_cardinality", {"relation": relation["name"], "between": relation["entities"], "card": card})]


def link_steps(choice: dict) -> list[tuple[str, dict]]:
    op = "link" if ":add:" in choice["target"] else "unlink"
    return [(op, {"actor": choice["oldName"], "useCase": choice["newName"]})]


def node_steps(choice: dict) -> list[tuple[str, dict]]:
    kind = "actor" if choice["target"].startswith("node:actor:") else "usecase"
    name, peer = choice["newName"], choice["oldName"]
    if kind == "actor":
        return [("add_actor", {"name": name, "kind": choice.get("actorKind") or "primary"}),
                ("link", {"actor": name, "useCase": peer})]
    return [("add_usecase", {"name": name}), ("link", {"actor": peer, "useCase": name})]
