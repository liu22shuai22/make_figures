"""Tool-calling agent that edits a working copy of the draft and returns one changeset."""
from __future__ import annotations

import copy
import json
import logging

from . import ops, plan, streaming
from .locale_util import copy as locale_copy, reply_language_instruction
from .types import TurnContext, TurnMessage, TurnResult

logger = logging.getLogger(__name__)

MAX_STEPS = 12
MAX_REPAIRS = 2
INSPECT = "inspect_draft"
PLAN = "plan.update"
_KIND_ZH = {"flow": "流程图", "er": "E-R 图", "usecase": "用例图", "sequence": "时序图"}

SYSTEM = """你是 Semantic Sand「语义沙」的{kind}编辑助手，用户正在工作台编辑一张{kind}。
你通过调用工具修改草稿的工作副本。全部修改会汇总成一张确认卡，用户逐条勾选确认后才会写入草稿。
- 用户要求修改时：先想清楚完整方案，再逐个调用工具；看每个工具的结果，失败就换个做法修正。
- 可用 plan.update 记下或更新本轮待办。
- 只做用户要求的修改，不要顺手改别的地方。
- 用户只是提问或要求检查时，直接用文字回答，不要调用修改工具。
- 修改完成后不再调用工具，用一两句话说明做了什么，不要输出 JSON。
{rules}
{language}
当前草稿：
{draft}"""


def _tools(module) -> list[dict]:
    tools = [
        {"name": INSPECT, "description": "查看工作副本当前的完整内容（含本轮已做的修改）。",
         "parameters": {"type": "object", "properties": {}}},
        {"name": PLAN, "description": "记下或更新本轮待办。多步修改时可先列出打算做的步骤，完成或取消后再更新状态。",
         "parameters": {"type": "object", "properties": {
             "items": {"type": "array", "description": "待办列表，每项可以是文字，或 {id, text, status}。status 为 pending、done 或 cancelled。"},
         }, "required": ["items"]}},
    ]
    for name, (_, description, properties, required) in module.OPS.items():
        tools.append({"name": name, "description": description,
                      "parameters": {"type": "object", "properties": properties, "required": required}})
    return tools


def _history(ctx: TurnContext) -> list[dict]:
    out = []
    for item in ctx.history:
        role = "assistant" if item.get("role") == "bot" else "user"
        out.append({"role": role, "content": item["text"]})
    return out


def run_edit_agent(ctx: TurnContext) -> TurnResult:
    from er_generator import LLMConfigurationError, LLMError

    kind = ctx.diagram_kind

    def reply(zh: str, en: str, ja: str, **trace) -> TurnResult:
        return TurnResult("product_tool", [TurnMessage("bot", locale_copy(ctx.locale, zh, en, ja=ja))],
                          trace={"tool": "draft.agent_edit", **trace})

    try:
        module = ops.module(kind)
        if not isinstance(ctx.spec, dict):
            raise ops.OpError("missing draft")
        draft = module.inspect(ctx.spec)
    except ops.OpError:
        return reply("请先打开要修改的草稿。", "Open the draft you want to edit first.",
                     "編集する下書きを先に開いてください。", blocked="no_draft")

    working = copy.deepcopy(ctx.spec)
    system = SYSTEM.format(kind=_KIND_ZH.get(kind, kind), rules=module.RULES,
                           language=reply_language_instruction(ctx.locale),
                           draft=json.dumps(draft, ensure_ascii=False))
    tools = _tools(module)
    request = str((ctx.args or {}).get("request") or "").strip() or ctx.message
    messages = _history(ctx) + [{"role": "user", "content": request}]
    records: list[tuple[str, ops.Applied]] = []
    todo: list[dict] = []
    repairs, invalid = 0, ""

    def execute(name: str, args: dict) -> dict:
        if name == INSPECT:
            return {"ok": True, "draft": module.inspect(working), **({"plan": todo} if todo else {})}
        if name == PLAN:
            try:
                todo[:] = plan.read_items(args.get("items"))
            except plan.PlanError as error:
                return {"ok": False, "error": str(error)}
            streaming.emit("status", locale_copy(ctx.locale, "已更新本轮计划。", "Updated this turn's plan.",
                                                 ja="今回の計画を更新しました。"))
            return {"ok": True, "plan": todo}
        if name not in module.OPS:
            return {"ok": False, "error": f"没有工具 {name}"}
        try:
            applied = ops.apply(kind, working, name, args)
        except ops.OpError as error:
            return {"ok": False, "error": str(error)}
        records.append((name, applied))
        result = {"ok": True, "done": applied.zh}
        if name == "add_node":
            result["id"] = applied.args["id"]
        streaming.emit("status", locale_copy(ctx.locale, applied.zh, applied.en))
        return result

    def before_finish(_text: str) -> str | None:
        nonlocal repairs, invalid
        if not records:
            return None
        try:
            module.validate(working)
            invalid = ""
            return None
        except ops.OpError as error:
            invalid = str(error)
            if repairs < MAX_REPAIRS:
                repairs += 1
                return f"修改后的草稿没有通过校验：{invalid}。请继续调用工具修正。"
            return None

    from .tool_loop import run_tool_loop
    try:
        outcome = run_tool_loop(messages, tools, system=system, execute=execute,
                                max_steps=MAX_STEPS, before_finish=before_finish)
    except LLMConfigurationError:
        return reply("请先在 API 平台导入并启用你自己的模型渠道。", "Enable your own model channel on the API platform first.",
                     "API プラットフォームで自分のモデルチャネルを有効にしてください。", error="config")
    except LLMError as error:
        logger.warning("Edit agent model call failed: %s", error)
        if not records:
            return reply(f"模型调用失败：{error}", f"The model call failed: {error}",
                         f"モデル呼び出しに失敗しました：{error}", error="llm")
        outcome = None
        stop = "llm"
        final_text = ""
        steps = []
    else:
        final_text, stop, steps = outcome.text, outcome.stop, outcome.steps
    if outcome is None:
        steps = []

    if records and (stop != "done" or invalid):
        try:
            module.validate(working)
            invalid = ""
        except ops.OpError as error:
            invalid = str(error)

    trace = {"tool": "draft.agent_edit", "agent_steps": steps, "agent_stop": stop, "ops": len(records)}
    if records and invalid:
        return reply(f"这轮改动没有通过流程校验（{invalid}），草稿未修改。请换个说法再试。",
                     f"These edits failed validation ({invalid}); the draft is unchanged. Try rephrasing.",
                     f"今回の変更は検証に通りませんでした（{invalid}）。下書きは変更されていません。",
                     **trace, error="invalid")
    texts = [final_text] if final_text else []
    if stop != "done":
        texts.append(locale_copy(ctx.locale, "本轮已提前停止，下面只列出停止前完成的改动。",
                                 "Stopped early; only edits finished before stopping are listed.",
                                 ja="途中で停止しました。停止前に完了した変更のみ表示します。"))
    actions = []
    if todo:
        actions.append({"type": "plan", "items": todo})
    if records:
        texts.append(locale_copy(ctx.locale, "请在下方逐条勾选要应用的改动，确认后才会写入草稿。",
                                 "Tick the edits to apply below; nothing changes until you confirm.",
                                 ja="適用する変更を下で選んで確定してください。"))
        change = {"type": "changeset", "diagram_kind": kind, "base_version": ops.draft_version(ctx.spec),
                  "ops": ops.changeset(records), "spec": working}
        if todo:
            change["plan"] = todo
        from .plugins import run_hooks
        change = run_hooks("on_changeset", change=change, ctx=ctx) or change
        actions.append(change)
    elif not texts:
        texts.append(locale_copy(ctx.locale, "这轮没有产生修改。", "No edits were made this turn.",
                                 ja="今回は変更がありません。"))
    return TurnResult("product_tool", [TurnMessage("bot", "\n".join(texts))], actions=actions, trace=trace)
