"""Allowlisted literature fetch for Skill Agent."""
from ..base import Plugin, PluginTool, ToolDefinition
from ...tools import sandbox_tool

PLUGIN = Plugin(
    name="lit",
    tools=(
        PluginTool("lit.fetch", ToolDefinition("product_tool", login=True, terminal=True), sandbox_tool.refuse_lit_fetch),
    ),
    runtime_tools=("lit.fetch",),
)
