"""Shared draft rename and multi-step edit."""
from ..base import Plugin, PluginTool, ToolDefinition, edit, schema
from ...tools import rename


def run_edit_agent(ctx):
    from ...agent_loop import run_edit_agent as run
    return run(ctx)

PLUGIN = Plugin(
    name="ops",
    ui_cards=("changeset",),
    tools=(
        PluginTool(
            "draft.propose_rename",
            edit(
                "rename", {"er", "usecase", "sequence"},
                "提出一次改名，确认后才会写入。",
                schema({
                    "oldName": {"type": "string"},
                    "newName": {"type": "string"},
                    "kind": {"type": "string", "description": "entity/relation/attribute/actor/usecase/participant/message，可省略"},
                    "owner": {"type": "string", "description": "属性所属对象或消息方向，可省略"},
                }, ["oldName", "newName"]),
            ),
            rename.propose_rename,
        ),
        PluginTool(
            "draft.agent_edit",
            ToolDefinition(
                "product_tool", login=True, kinds=frozenset({"flow", "er", "usecase", "sequence"}), workbench=True, terminal=True,
                description="多步修改当前草稿，结果以确认卡返回。",
                parameters=schema({"request": {"type": "string", "description": "完整的改图要求"}}, ["request"]),
            ),
            run_edit_agent,
        ),
    ),
)
