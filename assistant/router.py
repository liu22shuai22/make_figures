"""Route one turn: model structured plan with rule fallback (Phase 1)."""
from __future__ import annotations

from request_limits import BusyError
from assistant.runtime import TurnStopped

import logging
import re

from .knowledge import lookup_faq
from .policy import force_plan, has_binary_relation, is_edit_intent
from .registry import TOOLS
from .skills.router_prompt import ROUTER_SYSTEM, router_user_payload
from .types import RoutePlan, TurnContext

logger = logging.getLogger(__name__)

from .catalog import AGENT_EDIT_KINDS, CATALOG
_BAND_TOOLS = {band: {name for name, tool in CATALOG.items() if tool.band == band}
               for band in {tool.band for tool in CATALOG.values()}}



def route(ctx: TurnContext) -> RoutePlan:
    """Prefer model router when eligible; always safe to call repeatedly."""
    from .skill_store import select_skill
    if ctx.message.strip().startswith('/skill ') or select_skill(ctx):
        skill = select_skill(ctx)
        if skill and skill.get('mode') == 'agent':
            return RoutePlan('product_tool', 'skill.agent', 'installed_skill_agent')
        return RoutePlan('product_tool', 'skill.run', 'installed_skill')
    agent = agent_plan(ctx)
    if agent is not None:
        return agent
    forced = force_plan(ctx)
    # Keep cheap deterministic intents off the model (check / identity / clear edit).
    if forced is not None:
        return forced

    if lookup_faq(ctx.message, ctx.locale):
        return rule_route(ctx)

    model_plan = try_model_route(ctx)
    if model_plan is not None:
        return model_plan
    return rule_route(ctx)


# FAQ keys such as 开始 / 流程 / 登录 are also common node names, so edit wording must win over them.
_AGENT_EDIT_RE = re.compile(
    r"加|增|删|连|插入|去掉|移除|取消|改成|改为|修改|改名|换成|重命名|回到|指向|接到|拆|合并|移|"
    r"\b(?:add|remove|delete|rename|connect|insert|link|change|replace|move)\b",
    re.I,
)
_MULTI_EDIT_RE = re.compile(r"并且|并|同时|然后|以及|之后|接着|再|\band\b|\bthen\b", re.I)


def agent_plan(ctx: TurnContext) -> RoutePlan | None:
    """Kinds with a tool-calling editor send edits to it; questions keep their old routes."""
    if ctx.surface != "workbench" or ctx.diagram_kind not in AGENT_EDIT_KINDS:
        return None
    forced = force_plan(ctx)
    if forced is not None and forced.tool in {"usage.explain", "usage.explain_channel", "draft.open_review"}:
        return forced
    editish = bool(_AGENT_EDIT_RE.search(ctx.message) or is_edit_intent(ctx.message))
    if not editish and lookup_faq(ctx.message, ctx.locale):
        return RoutePlan(band="local_faq", tool="faq.answer", reason="knowledge_hit")
    # Flowcharts have no older edit tools, so every remaining message goes to the editor.
    if ctx.diagram_kind == "flow":
        return RoutePlan("product_tool", "draft.agent_edit", "agent_kind")
    # A single clear command keeps the old one-step card; anything broader goes to the editor.
    words = {"er": r"实体|联系", "usecase": r"包含|扩展|泛化|include|extend|generalize|依赖",
             "sequence": r"消息|参与者|生命线|顺序|之后|前面|后面"}[ctx.diagram_kind]
    broad = _MULTI_EDIT_RE.search(ctx.message) or re.search(words, ctx.message, re.I)
    if forced is not None and forced.tool.startswith("draft.propose_") and not broad:
        # These drafts have no attributes; a delete or attribute request belongs to the editor
        # only when it names something the diagram actually has.
        stray = forced.tool in {"draft.propose_delete_attribute", "draft.propose_attribute"} and (
            (ctx.diagram_kind == "usecase" and re.search(r"参与者|用例", ctx.message))
            or (ctx.diagram_kind == "sequence" and re.search(r"参与者|消息", ctx.message)))
        if not stray:
            return None
    if editish:
        return RoutePlan("product_tool", "draft.agent_edit", "agent_kind")
    return None


def rule_route(ctx: TurnContext) -> RoutePlan:
    agent = agent_plan(ctx)
    if agent is not None:
        return agent
    forced = force_plan(ctx)
    if forced is not None:
        return forced

    from .locale_util import normalize_locale
    locale = normalize_locale(ctx.locale)
    if lookup_faq(ctx.message, locale):
        return RoutePlan(band="local_faq", tool="faq.answer", reason="knowledge_hit")

    from .memory import last_topic, looks_like_follow_up
    from .tools.web_lookup import looks_like_lookup

    if looks_like_lookup(ctx.message):
        return RoutePlan(band="web_search", tool="web.lookup", reason="lookup_pattern")

    if last_topic(ctx) and looks_like_follow_up(ctx.message):
        return RoutePlan(band="web_search", tool="web.lookup", reason="follow_up_topic")

    return RoutePlan(band="refuse", tool="scope.refuse", reason="out_of_scope")


def can_model_route(ctx: TurnContext) -> bool:
    if not ctx.authenticated:
        return False
    try:
        from llm_providers import active_provider

        entry = active_provider()
    except TurnStopped:
        raise
    except BusyError:
        return False
    except Exception:  # noqa: BLE001
        return False
    if not entry:
        return False
    return bool(str(entry.get("api_key") or "").strip() and str(entry.get("model") or "").strip())


def try_model_route(ctx: TurnContext) -> RoutePlan | None:
    if not can_model_route(ctx):
        return None
    try:
        raw = _call_router_model(ctx)
        plan = parse_route_payload(raw)
        if plan is None:
            logger.info("Assistant model router returned unusable plan")
            return None
        plan.reason = f"model:{plan.reason}" if plan.reason else "model"
        return plan
    except TurnStopped:
        raise
    except BusyError:
        logger.info("Assistant model router busy; using rule route")
        return None
    except Exception as error:  # noqa: BLE001 — always fall back to rules
        logger.warning("Assistant model router failed (%s); using rule route", type(error).__name__)
        return None


def parse_route_payload(raw) -> RoutePlan | None:
    if not isinstance(raw, dict):
        return None
    band = str(raw.get("band") or "").strip()
    tool = str(raw.get("tool") or "").strip()
    reason = str(raw.get("reason") or "").strip()[:120]
    if band not in _BAND_TOOLS or tool not in TOOLS:
        return None
    if tool not in _BAND_TOOLS[band]:  # type: ignore[index]
        return None
    return RoutePlan(band=band, tool=tool, reason=reason or "model")  # type: ignore[arg-type]


def _call_router_model(ctx: TurnContext) -> dict:
    from er_generator import extract_json, llm_chat, llm_settings
    from llm_providers import apply_active_to_environ
    from token_usage import record_usage

    from .memory import last_topic

    apply_active_to_environ()
    provider, model, key, base_url = llm_settings()
    payload = router_user_payload(
        ctx.message,
        surface=ctx.surface,
        diagram_kind=ctx.diagram_kind,
        has_relations=has_binary_relation(ctx.spec),
        history_topic=last_topic(ctx),
    )
    reply = llm_chat(
        [{"role": "user", "content": payload}],
        provider,
        model,
        key,
        base_url,
        timeout=20,
        stream=False,
        system_prompt=ROUTER_SYSTEM,
        on_usage=record_usage,
    )
    return extract_json(reply)
