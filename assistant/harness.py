"""Execute turns: connector-split product tools, or a capped agent loop."""
from __future__ import annotations

from request_limits import BusyError

from dataclasses import replace
import logging
import re
from time import perf_counter

from .loop import MAX_AGENT_STEPS, decide_continue, tool_status
from .policy import preflight
from .registry import run_tool
from .router import can_model_route, route, rule_route
from .types import RoutePlan, TurnContext, TurnMessage, TurnResult

logger = logging.getLogger(__name__)

# Explicit multi-tool: connectors, hard cap, product tools (no web / refuse).
_SEPARATOR = re.compile(r"[；;。？?]|(?:然后|并且|顺便|再帮我|同时)|\band (?:then|also)\b", re.I)
_MAX_PARTS = 3
from .catalog import CATALOG
from .runtime import TurnStopped, check_budget, current_budget
_COMBINABLE_TOOLS = frozenset(name for name, tool in CATALOG.items() if tool.combinable)



def _requests(ctx: TurnContext) -> list[tuple[TurnContext, RoutePlan | None]]:
    parts = [part.strip(" ，,") for part in _SEPARATOR.split(ctx.message) if part.strip(" ，,")]
    if 2 <= len(parts) <= _MAX_PARTS:
        requests = [replace(ctx, message=part) for part in parts]
        plans = [rule_route(request) for request in requests]
        tools = [plan.tool for plan in plans]
        if len(set(tools)) == len(tools) and all(tool in _COMBINABLE_TOOLS for tool in tools):
            return list(zip(requests, plans))
    return [(ctx, None)]


def execute_turn(ctx: TurnContext) -> TurnResult:
    start = perf_counter()
    steps: list[dict] = []

    def record(stage: str, name: str, status: str, since: float) -> None:
        now = perf_counter()
        steps.append({
            "stage": stage,
            "name": name,
            "status": status,
            "startMs": round((since - start) * 1000),
            "durationMs": round((now - since) * 1000),
        })

    early = preflight(ctx)
    record("policy", "preflight", "blocked" if early else "ok", start)
    if early:
        early.trace["steps"] = steps
        return early

    eligible = can_model_route(ctx)
    clauses = _requests(ctx)
    # Connector-split stays a plain sequential pass (no agent continue on top).
    if len(clauses) > 1:
        return _run_sequence(ctx, clauses, steps, start, eligible, record, agent_loop=False)

    return _run_sequence(ctx, clauses, steps, start, eligible, record, agent_loop=True)


def _run_sequence(ctx, clauses, steps, start, eligible, record, *, agent_loop: bool) -> TurnResult:
    merged = TurnResult("refuse")
    planned_at = perf_counter()
    tools_run: list[str] = []
    stop_reason = "done"
    looped = False

    try:
        for request, plan in clauses:
            check_budget()
            if plan is None:
                plan = route(request)
                if plan is None:
                    from .chat_loop import run_chat_loop
                    from .router import can_model_route
                    result = None
                    if can_model_route(request):
                        try:
                            result = run_chat_loop(request)
                        except BusyError:
                            result = None  # fall back to rules when the model slot is busy
                    if result is not None:
                        tools_run.extend(result.trace.get("tools") or ["chat.loop"])
                        for message in result.messages:
                            message.band, message.trace = result.band, dict(result.trace)
                        merged.band = result.band
                        merged.messages.extend(result.messages)
                        merged.actions.extend(result.actions)
                        merged.edits.extend(result.edits)
                        merged.cardinality = result.cardinality or merged.cardinality
                        merged.trace = {**result.trace, "route_reason": "chat_loop", "routed_by_model": True}
                        for item in result.trace.get("agent_steps") or []:
                            if not isinstance(item, dict):
                                continue
                            step = {
                                "stage": "skill",
                                "name": str(item.get("tool") or "step"),
                                "status": "ok" if item.get("ok") else "error",
                                "startMs": round((perf_counter() - start) * 1000),
                                "durationMs": int(item.get("durationMs") or 0),
                            }
                            if item.get("args"):
                                step["args"] = str(item["args"])[:160]
                            steps.append(step)
                        stop_reason = str(result.trace.get("agent_stop") or "done")
                        break
                    plan = rule_route(request)
            while True:
                tool = plan.tool or "scope.refuse"
                model_route = str(plan.reason).startswith("model:") or plan.reason in {"model", "loop:model"}
                route_label = "loop" if str(plan.reason).startswith("loop:") else ("model" if model_route else "rule")
                record("route", tool, route_label, planned_at)
                called_at = perf_counter()
                try:
                    check_budget()
                    result = run_tool(tool, request)
                except (BusyError, TurnStopped):
                    raise
                except Exception:
                    logger.exception("Assistant tool failed: %s", tool)
                    from .locale_util import copy
                    text = copy(
                        ctx.locale,
                        "这一步执行失败，请稍后重试。",
                        "This step failed. Please try again.",
                        ja="この手順は失敗しました。しばらくしてから再試行してください。",
                    )
                    result = TurnResult(plan.band, [TurnMessage("bot", text)], trace={"tool": tool, "error": "internal"})
                status = tool_status(result)
                record("tool", tool, status, called_at)
                tools_run.append(tool)
                for item in result.trace.get("agent_steps") or []:
                    if not isinstance(item, dict):
                        continue
                    step = {
                        "stage": "skill",
                        "name": str(item.get("tool") or "step"),
                        "status": "ok" if item.get("ok") else "error",
                        "startMs": round((perf_counter() - start) * 1000),
                        "durationMs": int(item.get("durationMs") or 0),
                    }
                    if item.get("args"):
                        step["args"] = str(item["args"])[:160]
                    steps.append(step)
                for message in result.messages:
                    message.band, message.trace = result.band, dict(result.trace)
                merged.band = result.band
                merged.messages.extend(result.messages)
                merged.actions.extend(result.actions)
                merged.edits.extend(result.edits)
                merged.cardinality = result.cardinality or merged.cardinality
                merged.trace = {
                    **result.trace,
                    "route_band": plan.band,
                    "route_tool": tool,
                    "route_reason": plan.reason,
                    "routed_by_model": model_route,
                    "model_router_eligible": eligible,
                }
                planned_at = perf_counter()

                if not agent_loop:
                    break
                if len(tools_run) >= MAX_AGENT_STEPS:
                    stop_reason = "max_steps"
                    break
                check_budget()
                nxt = decide_continue(ctx, tools_run=tools_run, last_tool=tool, last_result=result)
                if nxt is None:
                    stop_reason = "done"
                    break
                looped = True
                plan = nxt
                record("loop", nxt.tool or "continue", nxt.reason or "continue", planned_at)
                planned_at = perf_counter()

    except (TurnStopped, BusyError) as error:
        if isinstance(error, BusyError) and not merged.messages:
            raise
        stop_reason = error.reason if isinstance(error, TurnStopped) else "busy"
        from .locale_util import copy
        text = copy(
            ctx.locale,
            "本轮已停止，已保留完成的结果；未完成的操作请重新提出。",
            "Turn stopped. Completed results are kept; request unfinished actions again.",
            ja="このターンは停止しました。完了分は保持されます。未完了の操作は再度依頼してください。",
        )
        merged.messages.append(TurnMessage("bot", text))
        record("runtime", "stop", stop_reason, planned_at)
    budget = current_budget.get()
    merged.trace["runtime"] = {"stop_reason": stop_reason, "model_calls": budget.model_calls if budget else 0}
    merged.trace["steps"] = steps
    merged.trace["tools"] = tools_run
    merged.trace["combined"] = len(tools_run) > 1 and not looped
    merged.trace["agent_loop"] = looped
    if agent_loop:
        merged.trace["loop_stop"] = stop_reason
        merged.trace["loop_steps"] = len(tools_run)
    return merged
