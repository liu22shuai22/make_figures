"""Top-level Agent-only tools are refused; Skill Agent calls them directly."""
from ..types import TurnContext, TurnMessage, TurnResult

_MESSAGES = {
    'sandbox.exec': (
        'sandbox.exec 只能由 Agent Skill 在授权包内调用，不能作为普通对话工具直接执行。',
        'sandbox.exec is only available inside an authorized Agent Skill, not as a direct chat tool.',
    ),
    'skill.list_references': (
        'skill.list_references 只能在 Agent Skill 内调用。',
        'skill.list_references is only available inside an Agent Skill.',
    ),
    'skill.read_reference': (
        'skill.read_reference 只能在 Agent Skill 内调用。',
        'skill.read_reference is only available inside an Agent Skill.',
    ),
    'lit.fetch': (
        'lit.fetch 只能在声明 permissions.network 的 Agent Skill 内调用。',
        'lit.fetch is only available inside an Agent Skill with permissions.network.',
    ),
}


def refuse_direct(ctx: TurnContext) -> TurnResult:
    return _refuse(ctx, 'sandbox.exec')


def refuse_list_references(ctx: TurnContext) -> TurnResult:
    return _refuse(ctx, 'skill.list_references')


def refuse_read_reference(ctx: TurnContext) -> TurnResult:
    return _refuse(ctx, 'skill.read_reference')


def refuse_lit_fetch(ctx: TurnContext) -> TurnResult:
    return _refuse(ctx, 'lit.fetch')


def _refuse(ctx: TurnContext, tool: str) -> TurnResult:
    from ..locale_util import copy

    zh, en = _MESSAGES[tool]
    return TurnResult(
        'refuse',
        [TurnMessage('bot', copy(ctx.locale, zh, en))],
        trace={'tool': tool, 'blocked': 'agent_only'},
    )
