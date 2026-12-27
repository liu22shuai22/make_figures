"""Installed Skill review, agent, and reference tools."""
from ..base import Plugin, PluginTool, ToolDefinition
from ...tools import sandbox_tool


def execute_skill(ctx):
    from ...skill_store import execute_skill as run
    return run(ctx)

PLUGIN = Plugin(
    name="skills",
    tools=(
        PluginTool("skill.run", ToolDefinition("product_tool", login=True, terminal=True), execute_skill),
        PluginTool("skill.agent", ToolDefinition("product_tool", login=True, terminal=True), execute_skill),
        PluginTool("skill.list_references", ToolDefinition("product_tool", login=True, terminal=True), sandbox_tool.refuse_list_references),
        PluginTool("skill.read_reference", ToolDefinition("product_tool", login=True, terminal=True), sandbox_tool.refuse_read_reference),
    ),
    runtime_tools=("skill.list_references", "skill.read_reference"),
)
