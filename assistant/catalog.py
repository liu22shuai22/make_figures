"""Single source of tool access, routing and execution capabilities."""
from dataclasses import dataclass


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


def edit(operation, kinds):
    return ToolDefinition("product_tool", True, frozenset(kinds), True, True,
                          loopable=operation == "cardinality", combinable=operation == "cardinality", edit=operation)


CATALOG = {
    # Skills may run on welcome (general agents) or workbench; kind checks happen inside handlers.
    "skill.run": ToolDefinition("product_tool", login=True, terminal=True),
    "skill.agent": ToolDefinition("product_tool", login=True, terminal=True),
    "sandbox.exec": ToolDefinition("product_tool", login=True, terminal=True),
    "skill.list_references": ToolDefinition("product_tool", login=True, terminal=True),
    "skill.read_reference": ToolDefinition("product_tool", login=True, terminal=True),
    "lit.fetch": ToolDefinition("product_tool", login=True, terminal=True),
    "faq.answer": ToolDefinition("local_faq", loopable=True, combinable=True),
    "scope.refuse": ToolDefinition("refuse", terminal=True),
    "usage.explain_channel": ToolDefinition("local_faq", loopable=True, combinable=True),
    "usage.explain": ToolDefinition("local_faq", loopable=True, combinable=True),
    "draft.open_review": ToolDefinition("open_review", kinds=frozenset({"er", "usecase", "sequence"}), workbench=True, loopable=True, combinable=True),
    "web.lookup": ToolDefinition("web_search", login=True, loopable=True),
    "draft.propose_cardinality": edit("cardinality", {"er"}),
    "draft.propose_rename": edit("rename", {"er", "usecase", "sequence"}),
    "draft.propose_attribute": edit("add_attribute", {"er"}),
    "draft.propose_delete_attribute": edit("delete_attribute", {"er"}),
    "draft.propose_link": edit("usecase_link", {"usecase"}),
    "draft.propose_node": edit("usecase_node", {"usecase"}),
    "draft.agent_edit": ToolDefinition("product_tool", login=True, kinds=frozenset({"flow", "er", "usecase", "sequence"}), workbench=True, terminal=True),
}

AGENT_EDIT_KINDS = CATALOG["draft.agent_edit"].kinds
