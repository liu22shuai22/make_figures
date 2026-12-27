"""Controlled public encyclopedia lookup."""
from ..base import Plugin, PluginTool, ToolDefinition, schema
from ...tools import web_lookup

PLUGIN = Plugin(
    name="web-lookup",
    tools=(
        PluginTool(
            "web.lookup",
            ToolDefinition(
                "web_search", login=True, loopable=True,
                description="受控检索公开百科。",
                parameters=schema({"query": {"type": "string", "description": "要查的名称或概念"}}, ["query"]),
            ),
            web_lookup.lookup,
        ),
    ),
)
