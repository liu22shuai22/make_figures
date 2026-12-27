"""Sandbox execution for Skill scripts."""
from ..base import Plugin, PluginTool, ToolDefinition
from ...tools import sandbox_tool

PLUGIN = Plugin(
    name="sandbox",
    tools=(
        PluginTool("sandbox.exec", ToolDefinition("product_tool", login=True, terminal=True), sandbox_tool.refuse_direct),
    ),
    runtime_tools=("sandbox.exec",),
)
