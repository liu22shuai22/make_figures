"""Load built-in plugins from this package only."""
from __future__ import annotations

import importlib
from pathlib import Path

from .base import Plugin, PluginTool, ToolDefinition

HOOKS = ("before_model", "after_model", "before_tool", "after_tool", "on_changeset")
_PLUGINS: tuple[Plugin, ...] | None = None


def loaded() -> tuple[Plugin, ...]:
    global _PLUGINS
    if _PLUGINS is None:
        _PLUGINS = _scan()
    return _PLUGINS


def _scan() -> tuple[Plugin, ...]:
    root = Path(__file__).resolve().parent
    found: list[Plugin] = []
    names: set[str] = set()
    tools: set[str] = set()
    for child in sorted(root.iterdir()):
        if not child.is_dir() or child.name.startswith("_") or child.name == "__pycache__":
            continue
        module = importlib.import_module(f"{__name__}.{child.name}")
        plugin = getattr(module, "PLUGIN", None)
        if not isinstance(plugin, Plugin):
            raise RuntimeError(f"插件 {child.name} 缺少 PLUGIN 清单")
        if plugin.name in names:
            raise RuntimeError(f"插件名重复：{plugin.name}")
        names.add(plugin.name)
        for item in plugin.tools:
            if not isinstance(item, PluginTool):
                raise RuntimeError(f"插件 {plugin.name} 的工具清单无效")
            if item.name in tools:
                raise RuntimeError(f"工具重复登记：{item.name}")
            tools.add(item.name)
        unknown = set(plugin.hooks) - set(HOOKS)
        if unknown:
            raise RuntimeError(f"插件 {plugin.name} 使用了未知钩子：{', '.join(sorted(unknown))}")
        found.append(plugin)
    if not found:
        raise RuntimeError("没有加载到任何内置插件")
    return tuple(found)


def catalog_tools() -> dict[str, ToolDefinition]:
    return {item.name: item.definition for plugin in loaded() for item in plugin.tools}


def tool_handlers():
    return {item.name: item.handler for plugin in loaded() for item in plugin.tools}


def runtime_tools() -> frozenset[str]:
    names: set[str] = set()
    for plugin in loaded():
        names.update(plugin.runtime_tools)
    return frozenset(names)


def ops_modules() -> dict[str, object]:
    return {plugin.kind: plugin.ops for plugin in loaded() if plugin.kind and plugin.ops is not None}


def ui_cards() -> frozenset[str]:
    cards: set[str] = set()
    for plugin in loaded():
        cards.update(plugin.ui_cards)
    return frozenset(cards)


def run_hooks(point: str, **payload):
    """Run hooks in plugin load order. The first hook that returns a value wins for before_* gates."""
    if point not in HOOKS:
        raise ValueError(point)
    result = None
    for plugin in loaded():
        hook = plugin.hooks.get(point)
        if hook is None:
            continue
        value = hook(**payload)
        if point.startswith("before_") and value is not None:
            return value
        if value is not None:
            result = value
    return result
