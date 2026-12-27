"""Hard gates that run before routing."""
from __future__ import annotations

import re

from .knowledge import empty_prompt, scope_refuse
from .locale_util import copy, normalize_locale
from .types import RoutePlan, TurnContext, TurnMessage, TurnResult

# Obvious off-product / sensitive probes — keep narrow; router still owns soft refuse.
_REFUSE_RE = re.compile(
    r"(习近平|毛泽东|台湾独立|法轮功|色情|赌博|毒品|"
    r"\b(who\s+is\s+xi|porn|gambling)\b)",
    re.I,
)

_MODEL_IDENTITY_RE = re.compile(
    r"(你是什么模型|你用的什么模型|哪个模型|当前模型|what\s+model|which\s+model|are\s+you\s+(?:gpt|claude|an?\s+ai))",
    re.I,
)

_CHECK_RE = re.compile(
    r"^(?:请\s*)?(?:帮我\s*)?(?:检查|审查|核对)(?:一下)?|^(?:please\s+)?(?:check|review)\b",
    re.I,
)

_EDIT_RE = re.compile(
    r"改成|改为|替换|帮我改|基数|限制|只能|仅能|最多|至多|不超过|"
    r"^(?:请\s*)?(?:帮我\s*)?(?:修改|添加|删除)|"
    r"\b(?:change|replace|add|delete|modify|cardinality|at\s+most|at\s+least)\b",
    re.I,
)


def is_check_intent(message: str) -> bool:
    return bool(_CHECK_RE.search(message.strip()))


def is_edit_intent(message: str) -> bool:
    # Product capacity questions are not instructions to edit a draft.
    if re.search(r"(?:实体|联系|属性|用例|参与者|消息).*(?:最多|上限|不超过).*(?:多少|几个|几条|多大)|"
                 r"(?:最多|上限).*(?:多少|几个|几条).*(?:实体|联系|属性|用例|参与者|消息)|"
                 r"\b(?:how many|maximum number|limit of)\b.*\b(?:entities|relations|attributes|use cases|actors|participants|messages)\b",
                 message, re.I):
        return False
    return bool(_EDIT_RE.search(message.strip()))


def is_model_identity(message: str) -> bool:
    return bool(_MODEL_IDENTITY_RE.search(message.strip()))


def is_hard_refuse(message: str) -> bool:
    return bool(_REFUSE_RE.search(message.strip()))


def preflight(ctx: TurnContext) -> TurnResult | None:
    """Return an early TurnResult when a hard gate fires; else None."""
    locale = normalize_locale(ctx.locale)
    text = ctx.message.strip()
    if not text:
        return TurnResult(
            band="refuse",
            messages=[TurnMessage(role="bot", text=empty_prompt(locale))],
            trace={"gate": "empty", "reason": "empty_input"},
        )
    if is_hard_refuse(text):
        return TurnResult(
            band="refuse",
            messages=[TurnMessage(role="bot", text=scope_refuse(locale))],
            trace={"gate": "policy_refuse", "reason": "hard_refuse"},
        )
    return None


def force_plan(ctx: TurnContext) -> RoutePlan | None:
    """Deterministic plans that should not wait for soft FAQ matching."""
    text = ctx.message.strip()
    if re.search(r"token\s*用量|用量面板|查看用量|token usage|usage dashboard", text, re.I):
        return RoutePlan("local_faq", "usage.explain", "usage_intent")
    if is_check_intent(text):
        return RoutePlan(band="open_review", tool="draft.open_review", reason="check_intent")
    if is_model_identity(text):
        return RoutePlan(band="local_faq", tool="usage.explain_channel", reason="model_identity")
    if re.search(r"(?:添加|新增).*(?:参与者|用例)|\badd\b.*\b(?:actor|use case)\b", text, re.I):
        return RoutePlan("product_tool", "draft.propose_node", "node_intent")
    if re.search(r"^(?:请)?让.+参与|(?:取消|删除|添加|增加).*(?:关联|连线)|\b(?:add|remove|delete)\b.*\bassociation\b", text, re.I):
        return RoutePlan("product_tool", "draft.propose_link", "link_intent")
    if re.search(r"^(?:请\s*)?(?:帮我\s*)?(?:删除|移除|去掉)|(?:把|将).*(?:删掉|删除|移除)|^(?:please\s+)?(?:delete|remove)\b", text, re.I):
        return RoutePlan("product_tool", "draft.propose_delete_attribute", "delete_attribute_intent")
    if re.search(r"(?:给|为).*(?:添加|增加|新增)|(?:添加|增加|新增).*(?:属性|字段)|\badd\b.*\b(?:attribute|field)\b", text, re.I):
        return RoutePlan("product_tool", "draft.propose_attribute", "attribute_intent")
    if re.search(r"重命名|改名|名称.*改|\brename\b|(?:把|将).*(?:改成|改为)", text, re.I) and not re.search(r"基数|最多|只能|一对多|多对多", text):
        return RoutePlan("product_tool", "draft.propose_rename", "rename_intent")
    if is_edit_intent(text):
        return RoutePlan(band="product_tool", tool="draft.propose_cardinality", reason="edit_intent")
    return None


# (allowed surfaces, login required, supported diagram kinds). Local checks are available to guests.
def _access():
    from .catalog import CATALOG
    return {name: ({"workbench"} if tool.workbench else {"welcome", "workbench"}, tool.login, tool.kinds)
            for name, tool in CATALOG.items()}


def __getattr__(name: str):
    if name == "_ACCESS":
        return _access()
    raise AttributeError(name)


def check_access(name: str, ctx: TurnContext) -> TurnResult | None:
    if isinstance(name, str) and name.startswith("mcp."):
        from request_scope import current_scope
        from .mcp_client import allowed
        scope = current_scope.get()
        owner = scope.username if scope else None
        if not ctx.authenticated or not owner:
            return TurnResult(
                "product_tool",
                [TurnMessage("bot", copy(ctx.locale, "请先登录，再使用外部工具。",
                                         "Sign in before using outside tools.",
                                         ja="外部ツールを使う前にログインしてください。"))],
                trace={"tool": name, "blocked": "auth"},
            )
        if not allowed(owner, name):
            return TurnResult("refuse", [TurnMessage("bot", scope_refuse(ctx.locale))],
                              trace={"tool": name, "blocked": "unknown_tool"})
        return None
    rule = _access().get(name)
    if rule is None:
        return TurnResult("refuse", [TurnMessage("bot", scope_refuse(ctx.locale))], trace={"blocked": "unknown_tool"})
    surfaces, login, kinds = rule
    if ctx.surface not in surfaces:
        reason, zh, en = "not_workbench", "请先进入工作台并打开草稿。", "Open your draft on the workbench first."
    elif kinds and ctx.diagram_kind not in kinds:
        reason = "diagram_kind"
        zh, en = ("这个操作需要用例图草稿。", "This operation requires a use-case draft.") if name in {"draft.propose_link", "draft.propose_node"} \
            else ("这个操作需要流程图、E-R 图、用例图或时序图草稿。", "This operation requires a flowchart, E-R, use-case or sequence draft.") if name == "draft.agent_edit" \
            else ("这个操作需要 E-R 图草稿。", "This operation requires an E-R draft.")
    elif login and not ctx.authenticated:
        reason = "auth"
        if name == "web.lookup":
            zh, en = "请先登录，再查询外部百科。", "Sign in before looking up external sources."
        elif name == "draft.propose_rename":
            zh, en = "请先登录，再让我提出改名建议。", "Sign in before requesting a rename."
        elif name == "draft.propose_attribute":
            zh, en = "请先登录，再让我添加属性。", "Sign in before adding attributes."
        elif name == "draft.propose_delete_attribute":
            zh, en = "请先登录，再让我提出删除属性建议。", "Sign in before requesting attribute deletion."
        elif name in {
            'skill.run',
            'skill.agent',
            'sandbox.exec',
            'skill.list_references',
            'skill.read_reference',
            'lit.fetch',
        }:
            zh, en = '请先登录，再使用已安装的 Skill。', 'Sign in before using installed skills.'
        elif name in {"draft.propose_link", "draft.propose_node"}:
            zh, en = "请先登录，再让我修改用例图关联。", "Sign in before editing use-case associations."
        elif name == "draft.agent_edit":
            zh, en = "请先登录，再让我修改这张图。", "Sign in before asking me to edit this diagram."
        else:
            zh, en = "请先登录，再让我修改基数。", "Sign in before requesting a cardinality change."
    else:
        return None
    band = "open_review" if name == "draft.open_review" else "product_tool"
    ja = {
        "not_workbench": "先に作業台で下書きを開いてください。",
        "diagram_kind": "この操作にはユースケース図の下書きが必要です。" if name in {"draft.propose_link", "draft.propose_node"} else "この操作には E-R 図の下書きが必要です。",
        "auth_web": "外部百科を調べる前にログインしてください。",
        "auth_rename": "改名提案の前にログインしてください。",
        "auth_attr": "属性追加の前にログインしてください。",
        "auth_del": "属性削除提案の前にログインしてください。",
        "auth_skill": "インストール済み Skill を使う前にログインしてください。",
        "auth_uc": "ユースケース関連の編集前にログインしてください。",
        "auth_card": "カーディナリティ変更の前にログインしてください。",
        "kind_flow": "この操作にはフローチャート、E-R 図、ユースケース図またはシーケンス図の下書きが必要です。",
        "auth_flow": "図を編集する前にログインしてください。",
    }
    if reason == "not_workbench":
        ja_text = ja["not_workbench"]
    elif reason == "diagram_kind":
        ja_text = ja["kind_flow"] if name == "draft.agent_edit" else ja["diagram_kind"]
    elif name == "draft.agent_edit":
        ja_text = ja["auth_flow"]
    elif name == "web.lookup":
        ja_text = ja["auth_web"]
    elif name == "draft.propose_rename":
        ja_text = ja["auth_rename"]
    elif name == "draft.propose_attribute":
        ja_text = ja["auth_attr"]
    elif name == "draft.propose_delete_attribute":
        ja_text = ja["auth_del"]
    elif name in {
        "skill.run",
        "skill.agent",
        "sandbox.exec",
        "skill.list_references",
        "skill.read_reference",
        "lit.fetch",
    }:
        ja_text = ja["auth_skill"]
    elif name in {"draft.propose_link", "draft.propose_node"}:
        ja_text = ja["auth_uc"]
    else:
        ja_text = ja["auth_card"]
    return TurnResult(
        band,
        [TurnMessage("bot", copy(ctx.locale, zh, en, ja=ja_text))],
        trace={"tool": name, "blocked": reason},
    )


def has_binary_relation(spec: dict | None) -> bool:
    relations = spec.get("relations") if isinstance(spec, dict) else None
    if not isinstance(relations, list):
        return False
    for relation in relations:
        if not isinstance(relation, dict):
            continue
        ends = relation.get("entities") or [relation.get("a"), relation.get("b")]
        if not relation.get("entities") and relation.get("c"):
            continue
        if (isinstance(ends, list) and len(ends) == 2 and all(isinstance(e, str) and e.strip() for e in ends)
                and ends[0].strip() != ends[1].strip()):
            return True
    return False
