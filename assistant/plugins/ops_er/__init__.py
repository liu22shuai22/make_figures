"""E-R draft operations."""
from ..base import Plugin, PluginTool, edit, schema
from ...ops import er
from ...tools import attribute, cardinality, delete_attribute

PLUGIN = Plugin(
    name="ops-er",
    kind="er",
    ops=er,
    ui_cards=("changeset",),
    tools=(
        PluginTool(
            "draft.propose_cardinality",
            edit(
                "cardinality", {"er"},
                "提出一项 E-R 基数修改，确认后才会写入。",
                schema({
                    "source": {"type": "string", "description": "从哪个实体出发"},
                    "target": {"type": "string", "description": "被计数、也就是要改基数的那一端"},
                    "card": {"type": "string", "enum": ["1", "m", "n", "p"]},
                }, ["source", "target", "card"]),
            ),
            cardinality.propose_cardinality,
        ),
        PluginTool(
            "draft.propose_attribute",
            edit(
                "add_attribute", {"er"},
                "提出添加一个 E-R 属性，确认后才会写入。",
                schema({
                    "owner": {"type": "string"},
                    "name": {"type": "string"},
                    "pk": {"type": "boolean"},
                }, ["owner", "name"]),
            ),
            attribute.propose_attribute,
        ),
        PluginTool(
            "draft.propose_delete_attribute",
            edit(
                "delete_attribute", {"er"},
                "提出删除一个 E-R 属性，确认后才会写入。",
                schema({
                    "owner": {"type": "string"},
                    "name": {"type": "string"},
                }, ["name"]),
            ),
            delete_attribute.propose_delete_attribute,
        ),
    ),
)
