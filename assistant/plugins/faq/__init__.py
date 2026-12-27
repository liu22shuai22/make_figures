"""Local product FAQ."""
from ..base import Plugin, PluginTool, ToolDefinition, schema
from ...tools import faq

PLUGIN = Plugin(
    name="faq",
    tools=(
        PluginTool(
            "faq.answer",
            ToolDefinition(
                "local_faq", loopable=True, combinable=True,
                description="回答产品用法。只有命中本地说明时才有结果。",
                parameters=schema({"question": {"type": "string", "description": "要查的产品问题"}}, ["question"]),
            ),
            faq.answer_faq,
        ),
    ),
)
