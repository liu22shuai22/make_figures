"""Tool registry assembled from built-in plugins."""
from __future__ import annotations

from collections.abc import Callable

from .catalog import CATALOG
from .plugins import run_hooks, tool_handlers
from .tools import faq
from .types import TurnContext, TurnResult
from .proposals import normalize_suggestions

ToolFn = Callable[[TurnContext], TurnResult]

TOOLS: dict[str, ToolFn] = tool_handlers()

assert set(TOOLS) == set(CATALOG), "Tool handlers and catalog must match"


def run_tool(name: str, ctx: TurnContext) -> TurnResult:
    blocked = run_hooks("before_tool", name=name, ctx=ctx)
    if blocked:
        return blocked
    tool = TOOLS.get(name)
    if tool is None:
        return faq.refuse_scope(ctx)
    result = normalize_suggestions(ctx, tool(ctx))
    run_hooks("after_tool", name=name, ctx=ctx, result=result)
    return result
