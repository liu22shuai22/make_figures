"""Core gates, usage answers, and structure review."""
from ..base import Plugin, PluginTool, ToolDefinition, schema
from ...runtime import check_budget
from ...session_log import emit
from ...tools import faq, review, usage_info


def before_tool(*, name, ctx, **_):
    from ...policy import check_access
    return check_access(name, ctx)


def after_tool(*, name, result, **_):
    # Loop tools already write argument summaries; this records the access outcome.
    if result.trace.get("blocked"):
        emit("tool_result", {"name": name, "ok": False, "error": str(result.trace.get("blocked"))[:160]})


def before_model(**_):
    check_budget()


def after_model(*, turn, provider="", model="", tools=None, messages=0, **_):
    emit("model_request", {
        "provider": provider,
        "model": model,
        "tools": [str(tool.get("name") or "") for tool in (tools or [])],
        "messages": messages,
    })
    if getattr(turn, "reasoning", ""):
        emit("reasoning", {"text": turn.reasoning[:8000]})
    emit("model_output", {
        "text": turn.text,
        "tool_calls": [{"name": call.name, "args": call.args} for call in turn.tool_calls],
        "visible": False,
    })


def on_changeset(*, change, **_):
    if not isinstance(change, dict) or change.get("type") != "changeset" or not change.get("ops"):
        raise ValueError("变更集无效")
    return change


PLUGIN = Plugin(
    name="core",
    tools=(
        PluginTool("scope.refuse", ToolDefinition("refuse", terminal=True), faq.refuse_scope),
        PluginTool(
            "usage.explain_channel",
            ToolDefinition(
                "local_faq", loopable=True, combinable=True,
                description="说明当前启用的模型渠道。",
                parameters=schema(),
            ),
            usage_info.explain_channel,
        ),
        PluginTool(
            "usage.explain",
            ToolDefinition(
                "local_faq", loopable=True, combinable=True,
                description="说明用量页统计什么。",
                parameters=schema(),
            ),
            usage_info.explain_usage,
        ),
        PluginTool(
            "draft.open_review",
            ToolDefinition(
                "open_review", kinds=frozenset({"er", "usecase", "sequence"}), workbench=True, loopable=True, combinable=True,
                description="仅在用户明确要求检查、审查或核对结构时，打开当前草稿的结构检查。",
                parameters=schema(),
            ),
            review.open_review,
        ),
    ),
    hooks={
        "before_tool": before_tool,
        "after_tool": after_tool,
        "before_model": before_model,
        "after_model": after_model,
        "on_changeset": on_changeset,
    },
)
