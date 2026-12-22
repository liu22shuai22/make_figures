"""Tool registry for the execution plane."""
from __future__ import annotations

from collections.abc import Callable

from .tools import cardinality, faq, review, usage_info, web_lookup, rename, attribute, delete_attribute, usecase_link, usecase_node, sandbox_tool
from .policy import check_access
from .types import TurnContext, TurnResult
from .catalog import CATALOG
from .proposals import normalize_suggestions
from .skill_store import execute_skill
from .agent_loop import run_edit_agent

ToolFn = Callable[[TurnContext], TurnResult]

TOOLS: dict[str, ToolFn] = {
    "skill.run": execute_skill,
    "skill.agent": execute_skill,
    "sandbox.exec": sandbox_tool.refuse_direct,
    "skill.list_references": sandbox_tool.refuse_list_references,
    "skill.read_reference": sandbox_tool.refuse_read_reference,
    "lit.fetch": sandbox_tool.refuse_lit_fetch,
    "faq.answer": faq.answer_faq,
    "scope.refuse": faq.refuse_scope,
    "usage.explain_channel": usage_info.explain_channel,
    "usage.explain": usage_info.explain_usage,
    "draft.propose_cardinality": cardinality.propose_cardinality,
    "draft.propose_rename": rename.propose_rename,
    "draft.propose_attribute": attribute.propose_attribute,
    "draft.propose_delete_attribute": delete_attribute.propose_delete_attribute,
    "draft.propose_link": usecase_link.propose_link,
    "draft.propose_node": usecase_node.propose_node,
    "draft.open_review": review.open_review,
    "web.lookup": web_lookup.lookup,
    "draft.agent_edit": run_edit_agent,
}


assert set(TOOLS) == set(CATALOG), "Tool handlers and catalog must match"

def run_tool(name: str, ctx: TurnContext) -> TurnResult:
    blocked = check_access(name, ctx)
    if blocked:
        return blocked
    tool = TOOLS.get(name)
    if tool is None:
        return faq.refuse_scope(ctx)
    return normalize_suggestions(ctx, tool(ctx))
