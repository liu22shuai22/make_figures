"""Ordinary chat on the shared tool-calling loop. Rule hits never enter here."""
from __future__ import annotations

import logging

from dataclasses import replace

from .catalog import CATALOG
from .locale_util import copy as locale_copy, reply_language_instruction
from .policy import check_access
from .registry import run_tool
from .tool_loop import MAX_STEPS, run_tool_loop
from .types import TurnContext, TurnMessage, TurnResult

logger = logging.getLogger(__name__)

_SKIP = frozenset({
    "skill.run", "skill.agent", "sandbox.exec", "skill.list_references",
    "skill.read_reference", "lit.fetch", "scope.refuse",
})

SYSTEM = """你是 Semantic Sand「语义沙」助手。
需要时调用工具，并按工具参数填写。
没有合适工具时直接回答用户。
{language}
当前页面：{surface}；图种：{kind}。"""


def _history(ctx: TurnContext) -> list[dict]:
    out = []
    for item in ctx.history:
        role = "assistant" if item.get("role") == "bot" else "user"
        out.append({"role": role, "content": item["text"]})
    return out


def _tools(ctx: TurnContext) -> list[dict]:
    tools = []
    for name, tool in CATALOG.items():
        if name in _SKIP or check_access(name, ctx) is not None:
            continue
        tools.append({
            "name": name,
            "description": tool.description or name,
            "parameters": tool.parameters or {"type": "object", "properties": {}},
        })
    return tools


def run_chat_loop(ctx: TurnContext) -> TurnResult:
    from er_generator import LLMConfigurationError, LLMError

    collected = TurnResult("refuse")
    tools_run: list[str] = []

    def execute(name: str, args: dict) -> dict:
        if name not in CATALOG or name in _SKIP:
            return {"ok": False, "error": f"没有工具 {name}"}
        result = run_tool(name, replace(ctx, args=args if isinstance(args, dict) else {}))
        tools_run.append(name)
        for message in result.messages:
            message.band, message.trace = result.band, dict(result.trace)
        collected.band = result.band
        collected.messages.extend(result.messages)
        collected.actions.extend(result.actions)
        collected.edits.extend(result.edits)
        collected.cardinality = result.cardinality or collected.cardinality
        collected.trace = dict(result.trace)
        text = "\n".join(item.text for item in result.messages)
        blocked = result.trace.get("blocked") or result.trace.get("error")
        return {"ok": not blocked, "text": text, "edits": len(result.edits),
                **({"error": blocked} if blocked else {})}

    system = SYSTEM.format(language=reply_language_instruction(ctx.locale),
                           surface=ctx.surface, kind=ctx.diagram_kind)
    messages = _history(ctx) + [{"role": "user", "content": ctx.message}]
    tools = _tools(ctx)
    try:
        outcome = run_tool_loop(messages, tools, system=system, execute=execute, max_steps=MAX_STEPS)
    except LLMConfigurationError:
        return TurnResult("product_tool", [TurnMessage("bot", locale_copy(
            ctx.locale, "请先在 API 平台导入并启用你自己的模型渠道。",
            "Enable your own model channel on the API platform first.",
            ja="API プラットフォームで自分のモデルチャネルを有効にしてください。"))],
            trace={"tool": "chat.loop", "error": "config"})
    except LLMError as error:
        logger.warning("Chat loop model call failed: %s", error)
        if not collected.messages:
            return TurnResult("refuse", [TurnMessage("bot", locale_copy(
                ctx.locale, f"模型调用失败：{error}", f"The model call failed: {error}",
                ja=f"モデル呼び出しに失敗しました：{error}"))],
                trace={"tool": "chat.loop", "error": "llm"})
        outcome = None

    if collected.messages:
        result = collected
    elif outcome and outcome.text:
        result = TurnResult("model", [TurnMessage("bot", outcome.text)], trace={"tool": "chat.loop"})
    else:
        result = TurnResult("refuse", [TurnMessage("bot", locale_copy(
            ctx.locale, "这轮没有得到回答。请换个说法再试。",
            "No answer this turn. Try rephrasing.",
            ja="今回は回答できませんでした。言い方を変えて再度お試しください。"))],
            trace={"tool": "chat.loop"})
    result.trace = {
        **result.trace,
        "tool": result.trace.get("tool") or "chat.loop",
        "chat_loop": True,
        "agent_steps": outcome.steps if outcome else [],
        "agent_stop": outcome.stop if outcome else "llm",
        "tools": tools_run,
    }
    if outcome and outcome.stop != "done" and outcome.text == "":
        result.messages.append(TurnMessage("bot", locale_copy(
            ctx.locale, "本轮已提前停止，已保留完成的结果。",
            "Stopped early; completed results are kept.",
            ja="途中で停止しました。完了分は保持されます。")))
    return result
