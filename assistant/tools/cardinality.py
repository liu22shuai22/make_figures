from __future__ import annotations

from ..locale_util import copy, normalize_locale
from ..policy import has_binary_relation
from ..types import TurnContext, TurnMessage, TurnResult


def propose_cardinality(ctx: TurnContext) -> TurnResult:
    locale = normalize_locale(ctx.locale)
    if not has_binary_relation(ctx.spec):
        text = copy(
            locale,
            "请先打开一份含有联系的 E-R 图草稿，再告诉我怎么改基数。",
            "Open an E-R draft with a relation before asking to change cardinality.",
            ja="関連のある E-R 下書きを開いてから、カーディナリティの変更を伝えてください。",
        )
        return TurnResult(
            band="product_tool",
            messages=[TurnMessage(role="bot", text=text)],
            trace={"tool": "draft.propose_cardinality", "blocked": "no_relation"},
        )

    from assistant_edit import propose_cardinality as propose
    from er_generator import (
        LLMConfigurationError,
        LLMError,
        LLMTimeoutError,
        SpecError,
        normalize_spec,
    )
    from llm_providers import apply_active_to_environ
    from pydantic import ValidationError

    from er_web_spec import public_spec, validate_web_spec

    try:
        apply_active_to_environ()
        model = normalize_spec(ctx.spec, report_isolated=False)
        validate_web_spec(model)
        relations = [
            {key: relation[key] for key in ("name", "entities", "card")}
            for relation in public_spec(model)["relations"]
        ]
        if not any(
            len(relation["entities"]) == 2 and len(set(relation["entities"])) == 2
            for relation in relations
        ):
            text = copy(
                locale,
                "请先添加一条连接两个不同实体的二元联系。",
                "Add a binary relation between two different entities first.",
                ja="先に異なる二つの実体を結ぶ二元関連を追加してください。",
            )
            return TurnResult(
                band="product_tool",
                messages=[TurnMessage(role="bot", text=text)],
                trace={"tool": "draft.propose_cardinality", "blocked": "no_binary"},
            )

        from ..tool_args import given_args
        from assistant_edit import resolve_cardinality_args
        args = given_args(ctx)
        if args.get("source") and args.get("target") and args.get("card"):
            result = resolve_cardinality_args(args, relations)
        else:
            result = propose(ctx.message, relations)
    except LLMConfigurationError:
        text = copy(
            locale,
            "未配置可用的大模型，请到 API 平台接入并启用渠道。",
            "No usable model channel — connect one in the API platform.",
            ja="利用可能なモデルがありません。API プラットフォームでチャネルを接続してください。",
        )
        return TurnResult(
            band="product_tool",
            messages=[TurnMessage(role="bot", text=text)],
            trace={"tool": "draft.propose_cardinality", "error": "config"},
        )
    except LLMTimeoutError:
        text = copy(
            locale,
            "理解修改要求超时，请稍后重试。",
            "Timed out while interpreting the edit. Try again shortly.",
            ja="変更内容の解釈がタイムアウトしました。しばらくしてから再試行してください。",
        )
        return TurnResult(
            band="product_tool",
            messages=[TurnMessage(role="bot", text=text)],
            trace={"tool": "draft.propose_cardinality", "error": "timeout"},
        )
    except LLMError as error:
        text = copy(
            locale,
            f"模型调用失败：{error}",
            f"Model call failed: {error}",
            ja=f"モデル呼び出しに失敗しました：{error}",
        )
        return TurnResult(
            band="product_tool",
            messages=[TurnMessage(role="bot", text=text)],
            trace={"tool": "draft.propose_cardinality", "error": "llm"},
        )
    except (SpecError, ValidationError, TypeError, KeyError, ValueError):
        text = copy(
            locale,
            "模型已返回，但基数修改建议的格式无效。",
            "The model replied, but the cardinality suggestion was invalid.",
            ja="モデルは応答しましたが、カーディナリティ提案の形式が無効です。",
        )
        return TurnResult(
            band="product_tool",
            messages=[TurnMessage(role="bot", text=text)],
            trace={"tool": "draft.propose_cardinality", "error": "shape"},
        )

    model_name = str(result.get("model") or "")
    choices = result.get("choices") or []
    if model_name:
        header = copy(
            locale,
            f"收到模型「{model_name}」的返回结果。",
            f"Received a response from {model_name}.",
            ja=f"モデル「{model_name}」からの応答を受け取りました。",
        )
    else:
        header = copy(
            locale,
            "已收到模型返回。",
            "Received a model response.",
            ja="モデルからの応答を受け取りました。",
        )
    if not choices:
        follow = copy(
            locale,
            "请说明要限制哪两个实体之间的数量，以及哪一端要改。例如「限制每个学生最多选一门课」。",
            "Name both entities and which end to change, e.g. limit each student to one course.",
            ja="どの二つの実体の間か、どちら側を変えるかを明示してください。例：「各学生は最大1科目まで」。",
        )
        return TurnResult(
            band="product_tool",
            messages=[
                TurnMessage(role="bot", text=header),
                TurnMessage(role="bot", text=follow),
            ],
            cardinality={"choices": [], "model": model_name},
            trace={"tool": "draft.propose_cardinality", "choices": 0, "model": model_name},
        )
    return TurnResult(
        band="product_tool",
        messages=[TurnMessage(role="bot", text=header)],
        cardinality={"choices": choices, "model": model_name},
        trace={"tool": "draft.propose_cardinality", "choices": len(choices), "model": model_name},
    )
