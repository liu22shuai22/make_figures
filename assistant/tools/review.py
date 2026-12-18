from __future__ import annotations

from ..locale_util import copy
from ..types import TurnContext, TurnMessage, TurnResult


def open_review(ctx: TurnContext) -> TurnResult:
    text = copy(
        ctx.locale,
        "可在「检查模型」查看当前草稿的结构检查结果。",
        "Open Check model to see structural findings for your draft.",
        ja="「モデルを検査」で現在の下書きの構造チェック結果を確認できます。",
    )
    return TurnResult(
        band="open_review",
        messages=[TurnMessage(role="bot", text=text)],
        actions=[{"type": "open_review"}],
        trace={"tool": "draft.open_review"},
    )
