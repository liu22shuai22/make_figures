"""Use-case draft operations."""
from ..base import Plugin, PluginTool, edit, schema
from ...ops import usecase
from ...tools import usecase_link, usecase_node

PLUGIN = Plugin(
    name="ops-usecase",
    kind="usecase",
    ops=usecase,
    ui_cards=("changeset",),
    tools=(
        PluginTool(
            "draft.propose_link",
            edit(
                "usecase_link", {"usecase"},
                "提出添加或删除一条参与者与用例的关联，确认后才会写入。",
                schema({
                    "operation": {"type": "string", "enum": ["add", "delete"]},
                    "actor": {"type": "string"},
                    "useCase": {"type": "string"},
                }, ["operation", "actor", "useCase"]),
            ),
            usecase_link.propose_link,
        ),
        PluginTool(
            "draft.propose_node",
            edit(
                "usecase_node", {"usecase"},
                "提出新增一个参与者或用例，确认后才会写入。",
                schema({
                    "kind": {"type": "string", "enum": ["actor", "usecase"]},
                    "name": {"type": "string"},
                    "peer": {"type": "string", "description": "要关联的已有对象，可省略"},
                    "actorKind": {"type": "string", "enum": ["primary", "secondary"]},
                }, ["kind", "name"]),
            ),
            usecase_node.propose_node,
        ),
    ),
)
