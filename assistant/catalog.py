"""Single source of tool access, routing and execution capabilities."""
from dataclasses import dataclass, field


def _schema(properties=None, required=None):
    return {"type": "object", "properties": properties or {}, "required": required or []}


@dataclass(frozen=True)
class ToolDefinition:
    band: str
    login: bool = False
    kinds: frozenset | None = None
    workbench: bool = False
    terminal: bool = False
    loopable: bool = False
    combinable: bool = False
    edit: str | None = None
    description: str = ""
    parameters: dict = field(default_factory=dict)


def edit(operation, kinds, description, parameters):
    return ToolDefinition("product_tool", True, frozenset(kinds), True, True,
                          loopable=operation == "cardinality", combinable=operation == "cardinality",
                          edit=operation, description=description, parameters=parameters)


CATALOG = {
    # Skills may run on welcome (general agents) or workbench; kind checks happen inside handlers.
    "skill.run": ToolDefinition("product_tool", login=True, terminal=True),
    "skill.agent": ToolDefinition("product_tool", login=True, terminal=True),
    "sandbox.exec": ToolDefinition("product_tool", login=True, terminal=True),
    "skill.list_references": ToolDefinition("product_tool", login=True, terminal=True),
    "skill.read_reference": ToolDefinition("product_tool", login=True, terminal=True),
    "lit.fetch": ToolDefinition("product_tool", login=True, terminal=True),
    "faq.answer": ToolDefinition(
        "local_faq", loopable=True, combinable=True,
        description="回答产品用法。只有命中本地说明时才有结果。",
        parameters=_schema({"question": {"type": "string", "description": "要查的产品问题"}}, ["question"]),
    ),
    "scope.refuse": ToolDefinition("refuse", terminal=True),
    "usage.explain_channel": ToolDefinition(
        "local_faq", loopable=True, combinable=True,
        description="说明当前启用的模型渠道。",
        parameters=_schema(),
    ),
    "usage.explain": ToolDefinition(
        "local_faq", loopable=True, combinable=True,
        description="说明用量页统计什么。",
        parameters=_schema(),
    ),
    "draft.open_review": ToolDefinition(
        "open_review", kinds=frozenset({"er", "usecase", "sequence"}), workbench=True, loopable=True, combinable=True,
        description="打开当前草稿的结构检查。",
        parameters=_schema(),
    ),
    "web.lookup": ToolDefinition(
        "web_search", login=True, loopable=True,
        description="受控检索公开百科。",
        parameters=_schema({"query": {"type": "string", "description": "要查的名称或概念"}}, ["query"]),
    ),
    "draft.propose_cardinality": edit(
        "cardinality", {"er"},
        "提出一项 E-R 基数修改，确认后才会写入。",
        _schema({
            "source": {"type": "string", "description": "从哪个实体出发"},
            "target": {"type": "string", "description": "被计数、也就是要改基数的那一端"},
            "card": {"type": "string", "enum": ["1", "m", "n", "p"]},
        }, ["source", "target", "card"]),
    ),
    "draft.propose_rename": edit(
        "rename", {"er", "usecase", "sequence"},
        "提出一次改名，确认后才会写入。",
        _schema({
            "oldName": {"type": "string"},
            "newName": {"type": "string"},
            "kind": {"type": "string", "description": "entity/relation/attribute/actor/usecase/participant/message，可省略"},
            "owner": {"type": "string", "description": "属性所属对象或消息方向，可省略"},
        }, ["oldName", "newName"]),
    ),
    "draft.propose_attribute": edit(
        "add_attribute", {"er"},
        "提出添加一个 E-R 属性，确认后才会写入。",
        _schema({
            "owner": {"type": "string"},
            "name": {"type": "string"},
            "pk": {"type": "boolean"},
        }, ["owner", "name"]),
    ),
    "draft.propose_delete_attribute": edit(
        "delete_attribute", {"er"},
        "提出删除一个 E-R 属性，确认后才会写入。",
        _schema({
            "owner": {"type": "string"},
            "name": {"type": "string"},
        }, ["name"]),
    ),
    "draft.propose_link": edit(
        "usecase_link", {"usecase"},
        "提出添加或删除一条参与者与用例的关联，确认后才会写入。",
        _schema({
            "operation": {"type": "string", "enum": ["add", "delete"]},
            "actor": {"type": "string"},
            "useCase": {"type": "string"},
        }, ["operation", "actor", "useCase"]),
    ),
    "draft.propose_node": edit(
        "usecase_node", {"usecase"},
        "提出新增一个参与者或用例，确认后才会写入。",
        _schema({
            "kind": {"type": "string", "enum": ["actor", "usecase"]},
            "name": {"type": "string"},
            "peer": {"type": "string", "description": "要关联的已有对象，可省略"},
            "actorKind": {"type": "string", "enum": ["primary", "secondary"]},
        }, ["kind", "name"]),
    ),
    "draft.agent_edit": ToolDefinition(
        "product_tool", login=True, kinds=frozenset({"flow", "er", "usecase", "sequence"}), workbench=True, terminal=True,
        description="多步修改当前草稿，结果以确认卡返回。",
        parameters=_schema({"request": {"type": "string", "description": "完整的改图要求"}}, ["request"]),
    ),
}

AGENT_EDIT_KINDS = CATALOG["draft.agent_edit"].kinds
