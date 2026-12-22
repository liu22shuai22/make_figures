"""Public entry for the assistant execution plane."""
from __future__ import annotations

from typing import Any

from .harness import execute_turn
from .locale_util import normalize_locale
from .memory import normalize_history
from .types import Locale, Surface, TurnContext, TurnResult


def run_turn(
    message: str,
    *,
    surface: Surface = "welcome",
    locale: Locale = "zh",
    diagram_kind: str = "er",
    spec: dict | None = None,
    authenticated: bool = False,
    source_text: str = '',
    history: list[Any] | None = None,
) -> TurnResult:
    ctx = TurnContext(
        message=message or "",
        surface=surface if surface in ("welcome", "workbench") else "welcome",
        locale=normalize_locale(locale),
        diagram_kind=diagram_kind or "er",
        spec=spec,
        authenticated=bool(authenticated),
        source_text=source_text,
        history=normalize_history(history),
    )
    from .agent_loop import MAX_STEPS
    from .catalog import AGENT_EDIT_KINDS
    from .runtime import turn_budget
    from .skill_store import select_skill
    skill = select_skill(ctx) if ctx.spec else None
    if skill and skill.get('mode') == 'agent':
        with turn_budget(seconds=120, max_model_calls=10):
            return execute_turn(ctx)
    if ctx.surface == 'workbench' and ctx.diagram_kind in AGENT_EDIT_KINDS:
        with turn_budget(seconds=60, max_model_calls=MAX_STEPS):
            return execute_turn(ctx)
    # Review skills keep the older three-call cap; ordinary chat gets the raised budget.
    with turn_budget(seconds=90 if skill else 60, max_model_calls=3 if skill else 12):
        return execute_turn(ctx)
