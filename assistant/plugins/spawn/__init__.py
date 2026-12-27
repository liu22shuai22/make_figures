"""Spawn a sub-agent with a subset of the current tools."""
from ..base import Plugin, PluginTool, ToolDefinition, schema
from ...spawn import spawn

PLUGIN = Plugin(
    name="spawn",
    tools=(
        PluginTool(
            "agent.spawn",
            ToolDefinition(
                "product_tool", login=True, loopable=True,
                description="把一项独立子任务交给子助手。子助手只能使用当前工具的一部分，不能直接改草稿。",
                parameters=schema({
                    "task": {"type": "string", "description": "子任务要完成的事"},
                    "tools": {"type": "array", "items": {"type": "string"}, "description": "允许使用的工具名，必须是当前工具的子集"},
                }, ["task"]),
            ),
            spawn,
        ),
    ),
)
