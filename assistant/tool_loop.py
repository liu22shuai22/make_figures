"""Shared tool-calling loop used by draft edits, ordinary chat, and Skill Agent."""
from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, field
from time import perf_counter

from request_limits import BusyError

from .limits import TOOL_OBSERVATION_MAX
from .runtime import TurnStopped, check_budget

MAX_STEPS = 12
_OBS_LIMIT = TOOL_OBSERVATION_MAX
_ARG_LIMIT = 160
_SECRET_KEYS = frozenset({"api_key", "key", "token", "password", "secret", "authorization"})


@dataclass
class LoopOutcome:
    text: str = ""
    stop: str = "done"
    steps: list[dict] = field(default_factory=list)


def clip(value) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text if len(text) <= _OBS_LIMIT else text[:_OBS_LIMIT] + "…"


def summarize_args(args) -> str:
    """Short, secret-safe summary of one tool call's arguments."""
    if not isinstance(args, dict) or not args:
        return ""
    parts = []
    for key, value in args.items():
        name = str(key)
        if name.lower() in _SECRET_KEYS:
            parts.append(f"{name}=*")
            continue
        text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
        text = " ".join(str(text).split())
        if len(text) > 40:
            text = text[:40] + "…"
        parts.append(f"{name}={text}")
    out = "，".join(parts)
    return out if len(out) <= _ARG_LIMIT else out[:_ARG_LIMIT] + "…"


def run_tool_loop(
    messages: list[dict],
    tools: list[dict],
    *,
    system: str,
    execute: Callable[[str, dict], dict],
    max_steps: int = MAX_STEPS,
    before_finish: Callable[[str], str | None] | None = None,
) -> LoopOutcome:
    """Call the model until it stops using tools or the step budget ends.

    execute(name, args) runs one tool and returns a JSON-serializable observation.
    before_finish(text) may return a repair prompt; the loop then continues.
    """
    from .model import chat_with_tools

    outcome = LoopOutcome()
    last_fail = ("", "", 0)
    try:
        for _ in range(max_steps):
            check_budget()
            turn = chat_with_tools(messages, tools, system=system)
            messages.append(turn.as_message())
            if not turn.tool_calls:
                if before_finish is not None:
                    repair = before_finish(turn.text)
                    if repair:
                        messages.append({"role": "user", "content": repair})
                        continue
                outcome.text = (turn.text or "").strip()
                return outcome
            for call in turn.tool_calls:
                check_budget()
                called_at = perf_counter()
                args = call.args if isinstance(call.args, dict) else {}
                try:
                    observation = execute(call.name, args)
                except (TurnStopped, BusyError):
                    raise
                except Exception as error:  # noqa: BLE001 — tool bugs become observations
                    observation = {"ok": False, "error": str(error)[:240]}
                ok = bool(observation.get("ok", True)) and not observation.get("error")
                duration = round((perf_counter() - called_at) * 1000)
                step = {"tool": call.name, "ok": ok, "durationMs": duration}
                summary = summarize_args(args)
                if summary:
                    step["args"] = summary
                outcome.steps.append(step)
                from .session_log import emit
                emit("tool_call", {"name": call.name, "args": summary})
                emit("tool_result", {"name": call.name, "ok": ok, "durationMs": duration,
                                     **({"error": str(observation.get("error"))[:160]} if observation.get("error") else {})})
                key = (call.name, json.dumps(call.args, ensure_ascii=False, sort_keys=True))
                if not ok and last_fail[0] == key[0] and last_fail[1] == key[1]:
                    last_fail = (key[0], key[1], last_fail[2] + 1)
                elif not ok:
                    last_fail = (key[0], key[1], 1)
                else:
                    last_fail = ("", "", 0)
                messages.append({
                    "role": "tool", "id": call.id, "name": call.name,
                    "content": clip(observation),
                })
                if observation.get("stop"):
                    outcome.text = str(observation.get("summary") or "").strip()
                    return outcome
                if last_fail[2] >= 2:
                    outcome.stop = "repeat_fail"
                    outcome.text = ""
                    return outcome
        outcome.stop = "max_steps"
        return outcome
    except TurnStopped as stopped:
        outcome.stop = stopped.reason
        return outcome
    except BusyError:
        if not outcome.steps:
            raise
        outcome.stop = "busy"
        return outcome
