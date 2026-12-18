from __future__ import annotations

from ..knowledge import lookup_faq, scope_refuse
from ..locale_util import normalize_locale
from ..types import TurnContext, TurnMessage, TurnResult


def answer_faq(ctx: TurnContext) -> TurnResult:
    locale = normalize_locale(ctx.locale)
    hit = lookup_faq(ctx.message, locale)
    if hit:
        return TurnResult(
            band="local_faq",
            messages=[TurnMessage(role="bot", text=hit)],
            trace={"tool": "faq.answer", "hit": True},
        )
    return TurnResult(
        band="refuse",
        messages=[TurnMessage(role="bot", text=scope_refuse(locale))],
        trace={"tool": "faq.answer", "hit": False},
    )


def refuse_scope(ctx: TurnContext) -> TurnResult:
    locale = normalize_locale(ctx.locale)
    return TurnResult(
        band="refuse",
        messages=[TurnMessage(role="bot", text=scope_refuse(locale))],
        trace={"tool": "scope.refuse"},
    )
