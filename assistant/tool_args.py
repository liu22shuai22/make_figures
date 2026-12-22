"""Structured arguments supplied by the chat loop. Rule routes leave this empty."""
from __future__ import annotations

from .types import TurnContext


def given_args(ctx: TurnContext) -> dict:
    args = getattr(ctx, "args", None)
    return args if isinstance(args, dict) else {}
