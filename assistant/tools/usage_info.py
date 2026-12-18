from __future__ import annotations

from ..locale_util import copy
from ..types import TurnContext, TurnMessage, TurnResult


def explain_usage(ctx: TurnContext) -> TurnResult:
    text = copy(
        ctx.locale,
        "用量页按服务商和渠道汇总本机记录的模型请求、输入和输出 Token。",
        "Usage shows this installation’s model requests and input/output tokens by provider and channel.",
        ja="利用量ページは、プロバイダとチャネルごとに本機のモデル要求数と入出力 Token を集計します。",
    )
    return TurnResult(
        "local_faq",
        [TurnMessage("bot", text)],
        actions=[{"type": "show_usage"}],
        trace={"tool": "usage.explain"},
    )


def explain_channel(ctx: TurnContext) -> TurnResult:
    try:
        from llm_providers import active_provider

        entry = active_provider()
    except Exception:  # noqa: BLE001 — never break the turn
        entry = None

    if not entry or not str(entry.get("model") or "").strip():
        text = copy(
            ctx.locale,
            "当前还没有接通可用的模型渠道。请到 API 平台接入并启用一条渠道；"
            "「使用问答」里的产品说明仍可本地回答，改基数等能力需要启用模型。",
            "No active model channel yet. Connect one in the API platform. "
            "Product Q&A still works locally; cardinality edits need an active model.",
            ja="利用可能なモデルチャネルがまだありません。API プラットフォームで接続して有効にしてください。"
            "製品 FAQ はローカルで答えられますが、カーディナリティ変更などにはモデルが必要です。",
        )
        return TurnResult(
            band="local_faq",
            messages=[TurnMessage(role="bot", text=text)],
            trace={"tool": "usage.explain_channel", "active": False},
        )

    name = str(entry.get("name") or entry.get("id") or "channel")
    model = str(entry.get("model"))
    host = str(entry.get("base_url") or "")
    host_bit = f" · {host}" if host else ""
    text = copy(
        ctx.locale,
        f"语义沙的「使用问答」里，产品说明走本地知识库；"
        f"改基数、用例语义审查等会调用你启用的渠道。"
        f"当前启用：{name} · 模型 {model}{host_bit}。",
        "Semantic Sand answers product FAQ from a local knowledge base; "
        "cardinality edits and use-case semantic review use your active channel. "
        f"Active now: {name} · model {model}{host_bit}.",
        ja=f"セマンティックサンドの FAQ はローカル知識ベース、カーディナリティ変更やユースケース検査は有効なチャネルを使います。"
        f"現在：{name} · モデル {model}{host_bit}。",
    )
    return TurnResult(
        band="local_faq",
        messages=[TurnMessage(role="bot", text=text)],
        trace={"tool": "usage.explain_channel", "active": True, "model": model, "name": name},
    )
