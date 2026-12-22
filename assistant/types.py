"""Shared types for one assistant turn."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

Band = Literal["local_faq", "product_tool", "refuse", "open_review", "web_search", "model"]
Surface = Literal["welcome", "workbench"]
Locale = Literal["zh", "zh-Hant", "ja", "en"]


@dataclass
class TurnContext:
    source_text: str = field(default='', kw_only=True)
    message: str
    surface: Surface = "welcome"
    locale: Locale = "zh"
    diagram_kind: str = "er"
    spec: dict | None = None
    authenticated: bool = False
    history: list[dict[str, str]] = field(default_factory=list)
    args: dict[str, Any] = field(default_factory=dict, kw_only=True)


@dataclass
class RoutePlan:
    band: Band
    tool: str | None = None
    reason: str = ""


@dataclass
class TurnMessage:
    role: Literal["bot"]
    text: str
    band: Band | None = None
    trace: dict[str, Any] = field(default_factory=dict)


@dataclass
class TurnResult:
    band: Band
    messages: list[TurnMessage] = field(default_factory=list)
    actions: list[dict[str, Any]] = field(default_factory=list)
    cardinality: dict[str, Any] | None = None
    trace: dict[str, Any] = field(default_factory=dict)

    edits: list[dict[str, Any]] = field(default_factory=list)
    applied_spec: dict[str, Any] | None = None
    undo_spec: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        payload = {
            "band": self.band,
            "messages": [{"role": item.role, "text": item.text, "band": item.band or self.band,
                          "trace": item.trace} for item in self.messages],
            "actions": self.actions,
            "cardinality": self.cardinality,
            "trace": self.trace,
            "edits": self.edits,
        }
        if self.applied_spec is not None:
            payload["applied_spec"] = self.applied_spec
        if self.undo_spec is not None:
            payload["undo_spec"] = self.undo_spec
        return payload
