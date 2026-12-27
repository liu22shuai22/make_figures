"""Sub-agents: same loop, subset of parent tools, no direct draft writes."""
from __future__ import annotations

from contextvars import ContextVar
from dataclasses import replace

from .locale_util import copy as locale_copy
from .types import TurnContext, TurnMessage, TurnResult

allowed_tools = ContextVar("assistant_allowed_tools", default=None)
_CHILD_BLOCK = frozenset({
    "agent.spawn", "skill.run", "skill.agent", "sandbox.exec",
    "skill.list_references", "skill.read_reference", "lit.fetch",
})


def spawn(ctx: TurnContext) -> TurnResult:
    from request_scope import current_scope
    from .chat_loop import run_chat_loop
    from .jobs import ACCOUNT_JOBS
    from .policy import check_access
    from .catalog import CATALOG

    args = ctx.args if isinstance(ctx.args, dict) else {}
    task = str(args.get("task") or ctx.message or "").strip()
    if not task:
        return TurnResult("refuse", [TurnMessage("bot", locale_copy(
            ctx.locale, "请说明子任务要做什么。", "Say what the subtask should do.",
            ja="サブタスクの内容を指定してください。"))], trace={"tool": "agent.spawn", "error": "empty"})
    parent = allowed_tools.get()
    available = {
        name for name in CATALOG
        if name not in _CHILD_BLOCK and check_access(name, ctx) is None
    }
    from .mcp_client import tool_names
    scope = current_scope.get()
    if ctx.authenticated and scope and scope.username:
        available.update(tool_names(scope.username))
    if parent is not None:
        available &= set(parent)
    requested = args.get("tools")
    if isinstance(requested, list) and requested:
        wanted = {str(item) for item in requested}
        if not wanted <= available:
            return TurnResult("refuse", [TurnMessage("bot", locale_copy(
                ctx.locale, "子任务只能使用当前可用工具的一部分。",
                "A subtask may only use a subset of the current tools.",
                ja="サブタスクは現在使えるツールの一部だけ使えます。"))],
                trace={"tool": "agent.spawn", "blocked": "tools"})
        available = wanted
    owner = scope.username if scope else None
    if owner:
        from . import job_store
        if job_store.active_count(owner) >= ACCOUNT_JOBS:
            return TurnResult("product_tool", [TurnMessage("bot", locale_copy(
                ctx.locale, "子任务已满，请等当前任务结束。",
                "Too many background tasks are running. Wait for one to finish.",
                ja="実行中のタスクが上限です。終わるまで待ってください。"))],
                trace={"tool": "agent.spawn", "blocked": "busy"})
    child = replace(ctx, message=task, history=[], args={})
    marker = allowed_tools.set(frozenset(available))
    log_token = None
    try:
        if owner:
            from . import session_log, session_store
            parent = session_log.current.get()
            if parent and session_store.save_enabled(owner):
                child_session = session_store.create(
                    owner, title=task, kind=ctx.diagram_kind, surface=ctx.surface,
                    parent_id=parent.session_id)
                session_store.append(owner, child_session["id"], [("user_message", {"text": task})])
                log_token = session_log.current.set(session_log.SessionLog(owner, child_session["id"]))
        result = run_chat_loop(child)
        if log_token is not None:
            from . import session_log
            child_log = session_log.current.get()
            if child_log:
                for item in result.messages:
                    session_log.emit("model_output", {
                        "text": item.text, "band": item.band or result.band, "visible": True,
                    })
    finally:
        allowed_tools.reset(marker)
        if log_token is not None:
            from . import session_log
            session_log.current.reset(log_token)
    text = "\n".join(item.text for item in result.messages).strip() or locale_copy(
        ctx.locale, "子任务已完成。", "The subtask finished.", ja="サブタスクが完了しました。")
    actions = [item for item in result.actions if item.get("type") != "apply_spec"]
    return TurnResult(
        result.band if result.messages else "product_tool",
        [TurnMessage("bot", text)],
        actions=actions,
        trace={"tool": "agent.spawn", "tools": sorted(available), "child_band": result.band},
    )
