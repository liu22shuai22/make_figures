"""Built-in plugin manifest types. User-uploaded Python is never loaded."""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from types import ModuleType
from typing import Any

from ..types import TurnContext, TurnResult

ToolFn = Callable[[TurnContext], TurnResult]
HookFn = Callable[..., Any]


def schema(properties=None, required=None):
    return {"type": "object", "properties": properties or {}, "required": required or []}


@dataclass(frozen=True)
class ToolDefinition:
    band: str
    login: bool = False
    kinds: frozenset | None = None
    workbench: bool = False
    terminal: bool = False
    loopable: bool = False
    combinable: bool = False
    edit: str | None = None
    description: str = ""
    parameters: dict = field(default_factory=dict)


def edit(operation, kinds, description, parameters):
    return ToolDefinition("product_tool", True, frozenset(kinds), True, True,
                          loopable=operation == "cardinality", combinable=operation == "cardinality",
                          edit=operation, description=description, parameters=parameters)


@dataclass(frozen=True)
class PluginTool:
    name: str
    definition: ToolDefinition
    handler: ToolFn


@dataclass(frozen=True)
class Plugin:
    name: str
    tools: tuple[PluginTool, ...] = ()
    runtime_tools: tuple[str, ...] = ()
    hooks: dict[str, HookFn] = field(default_factory=dict)
    ui_cards: tuple[str, ...] = ()
    kind: str | None = None
    ops: ModuleType | None = None
