"""Lightweight agent continue: rule-first, hard cap."""
from __future__ import annotations

import re

from .policy import is_edit_intent
from .types import RoutePlan, TurnContext, TurnResult

MAX_AGENT_STEPS = 12

# Tools that may run inside the loop (and may be chosen as a continue target).
from .catalog import CATALOG
LOOPABLE_TOOLS = frozenset(name for name, tool in CATALOG.items() if tool.loopable)


_STOP_STATUSES = frozenset({
    "error", "internal", "timeout", "llm", "config", "shape", "refused",
})


def tool_status(result: TurnResult) -> str:
    return str(
        result.trace.get("blocked")
        or result.trace.get("error")
        or result.trace.get("fallback")
        or (
            "refused" if result.band == "refuse"
            else "no_match" if result.trace.get("hit") is False
            else "ok"
        )
    )


def decide_continue(
    ctx: TurnContext,
    *,
    tools_run: list[str],
    last_tool: str,
    last_result: TurnResult,
) -> RoutePlan | None:
    """Return the next plan, or None to stop."""
    if len(tools_run) >= MAX_AGENT_STEPS:
        return None
    if last_tool in CATALOG and CATALOG[last_tool].terminal:
        return None
    status = tool_status(last_result)
    # FAQ miss is band=refuse with hit=False; still allow a follow-up encyclopedia try.
    faq_miss = last_tool == "faq.answer" and last_result.trace.get("hit") is False
    if last_result.band == "refuse" and not faq_miss:
        return None
    if status in _STOP_STATUSES and not faq_miss:
        return None

    used = set(tools_run)
    ruled = _rule_continue(ctx, used, last_tool, last_result, status)
    if ruled is not None:
        return ruled
    return None


def _rule_continue(
    ctx: TurnContext,
    used: set[str],
    last_tool: str,
    last_result: TurnResult,
    status: str,
) -> RoutePlan | None:
    from .tools.web_lookup import looks_like_lookup

    # FAQ miss on a lookup-shaped ask → try encyclopedia.
    if last_tool == "faq.answer" and status == "no_match" and "web.lookup" not in used:
        if looks_like_lookup(ctx.message):
            return RoutePlan("web_search", "web.lookup", "loop:faq_miss_to_web")

    # FAQ hit, but the same utterance also asks an encyclopedia question.
    if last_tool == "faq.answer" and status == "ok" and "web.lookup" not in used:
        if looks_like_lookup(ctx.message) and re.search(r"顺便|并且|同时|also|\band\b", ctx.message, re.I):
            return RoutePlan("web_search", "web.lookup", "loop:also_web")

    # Same utterance also asks for usage (when connector-split did not fire).
    if last_tool in {"faq.answer", "web.lookup", "usage.explain_channel"} and status in {"ok", "model_brief"}:
        if "usage.explain" not in used and re.search(
            r"token\s*用量|用量面板|查看用量|token usage|usage dashboard",
            ctx.message,
            re.I,
        ):
            return RoutePlan("local_faq", "usage.explain", "loop:also_usage")

    # Review then cardinality when the same ask clearly wants an edit.
    if last_tool == "draft.open_review" and "draft.propose_cardinality" not in used:
        if is_edit_intent(ctx.message):
            return RoutePlan("product_tool", "draft.propose_cardinality", "loop:also_cardinality")

    return None
