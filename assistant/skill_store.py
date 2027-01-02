"""Account-scoped skills: review packs and agent packages (with optional script bundles)."""
import json
import logging
import shutil
from time import monotonic
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any

from .skill_package import SkillPackage

__all__ = ['SkillPackage', 'builtin_packages', 'list_skills', 'install', 'change', 'select_skill', 'execute_skill', 'bundle_dir']

from app_paths import data_dir

DB_PATH = data_dir() / 'assistant-skills.sqlite3'
BUNDLE_ROOT = data_dir() / 'assistant-skill-bundles'
logger = logging.getLogger(__name__)


def builtin_packages():
    return [
        SkillPackage(
            id='er-design-review', name='E-R 设计审查', version='1.0.0',
            description='只读检查实体、属性、联系与基数；不凭常识补充业务需求。', diagram_kind='er',
            triggers=['E-R 设计审查', 'ER设计审查'],
            instructions='检查重复建模、主键与联系端点、基数的一致性。区分确定的结构问题与需要业务确认的问题；不要凭常识认定遗漏。',
        ),
        SkillPackage(
            id='uml-usecase-review', name='UML 用例审查', version='1.0.0',
            description='只读检查角色职责、用例目标和依赖语义。', diagram_kind='usecase',
            triggers=['UML 用例审查', '用例设计审查'],
            instructions='检查参与者职责、孤立节点与 include/extend/generalize 的语义。没有业务原文支持的判断标为待确认。不要将先后发生误当成 extend。',
        ),
        SkillPackage(
            id='uml-sequence-review', name='UML 时序审查', version='1.0.0',
            description='只读检查参与者、消息标签与交互顺序的一致性。', diagram_kind='sequence',
            triggers=['UML 时序审查', '时序图审查', '时序设计审查'],
            instructions='检查参与者命名、消息方向与标签是否与业务原文一致。没有原文支持的判断标为待确认；不要凭常识补造交互步骤。',
        ),
        SkillPackage(
            id='flow-design-review', name='流程图审查', version='1.0.0',
            description='只读检查开始/结束、判断分支、连线端点与步骤命名。', diagram_kind='flow',
            triggers=['流程图审查', '流程设计审查'],
            instructions='检查节点类型、判断是否有分支、连线是否指向现有节点，以及步骤名称是否与业务原文一致。没有原文支持的判断标为待确认；不要凭常识补造步骤。',
        ),
    ]


def _connect():
    db = sqlite3.connect(DB_PATH, timeout=2)
    db.execute('CREATE TABLE IF NOT EXISTS skills (owner TEXT, id TEXT, package TEXT NOT NULL, enabled INTEGER NOT NULL, PRIMARY KEY(owner,id))')
    return db


def list_skills(owner, *, details=False):
    with closing(_connect()) as db:
        rows = db.execute('SELECT package,enabled FROM skills WHERE owner=? ORDER BY id', (owner,)).fetchall()
    hidden = {'instructions'} if not details else set()
    result = []
    for raw, enabled in rows:
        data = json.loads(raw)
        item = {k: v for k, v in data.items() if k not in hidden}
        item['enabled'] = bool(enabled)
        result.append(item)
    return result


def bundle_dir(owner: str, skill_id: str) -> Path:
    return BUNDLE_ROOT / owner / skill_id


def installed_package(owner: str, skill_id: str) -> SkillPackage | None:
    with closing(_connect()) as db:
        row = db.execute(
            'SELECT package,enabled FROM skills WHERE owner=? AND id=?',
            (owner, skill_id),
        ).fetchone()
    if not row or not row[1]:
        return None
    return SkillPackage.model_validate(json.loads(row[0]))


def install(owner, package):
    files = None
    if isinstance(package, dict):
        files = package.pop('_bundle_files', None)
        package.pop('_bundle_assets', None)
    package = SkillPackage.model_validate(package)
    with closing(_connect()) as db, db:
        count = db.execute('SELECT COUNT(*) FROM skills WHERE owner=?', (owner,)).fetchone()[0]
        exists = db.execute('SELECT 1 FROM skills WHERE owner=? AND id=?', (owner, package.id)).fetchone()
        if count >= 20 and not exists:
            raise ValueError('每个账号最多安装 20 个 Skill')
        target = bundle_dir(owner, package.id)
        if target.exists():
            shutil.rmtree(target, ignore_errors=True)
        if files:
            target.mkdir(parents=True, exist_ok=True)
            try:
                for rel, content in files.items():
                    path = (target / rel.replace('\\', '/')).resolve()
                    if not str(path).startswith(str(target.resolve())):
                        raise ValueError('bundle 路径非法')
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(content if isinstance(content, (bytes, bytearray)) else bytes(content))
            except OSError as error:
                shutil.rmtree(target, ignore_errors=True)
                raise ValueError(f'Skill bundle 写入失败：{error}') from error
        elif package.has_scripts or package.permissions.exec:
            raise ValueError('声明了脚本权限但未提供 bundle 文件')
        db.execute(
            'INSERT INTO skills VALUES (?,?,?,1) ON CONFLICT(owner,id) DO UPDATE SET package=excluded.package,enabled=1',
            (owner, package.id, package.model_dump_json()),
        )


def change(owner, skill_id, enabled=None):
    with closing(_connect()) as db, db:
        if enabled is None:
            db.execute('DELETE FROM skills WHERE owner=? AND id=?', (owner, skill_id))
            shutil.rmtree(bundle_dir(owner, skill_id), ignore_errors=True)
        else:
            db.execute('UPDATE skills SET enabled=? WHERE owner=? AND id=?', (int(enabled), owner, skill_id))


def select_skill(ctx):
    """Pick one enabled skill. General skills work on welcome/workbench; diagram skills need kind match."""
    from request_scope import current_scope
    scope = current_scope.get()
    if not ctx.authenticated or not scope or not scope.username:
        return None
    if ctx.surface not in {'welcome', 'workbench'}:
        return None
    message = ctx.message.strip()
    exact_id = message[7:].strip() if message.startswith('/skill ') else None
    enabled = [s for s in list_skills(scope.username) if s.get('enabled')]
    if exact_id:
        hits = [s for s in enabled if s['id'] == exact_id]
        if len(hits) == 1:
            skill = hits[0]
            kind = skill.get('diagram_kind')
            if kind and ctx.surface == 'workbench' and kind != ctx.diagram_kind:
                return None
            if kind and skill.get('mode') == 'review' and ctx.surface != 'workbench':
                return None
            return skill
        return None

    def triggered(skill):
        return any(t.casefold() in message.casefold() for t in (skill.get('triggers') or []))

    diagram_hits = [
        s for s in enabled
        if s.get('diagram_kind') and s['diagram_kind'] == ctx.diagram_kind and triggered(s)
        and (ctx.surface == 'workbench' or s.get('mode') == 'agent')
    ]
    general_hits = [
        s for s in enabled
        if not s.get('diagram_kind') and triggered(s)
    ]
    # Prefer diagram-specific over general when both match.
    if len(diagram_hits) == 1 and not general_hits:
        return diagram_hits[0]
    if len(diagram_hits) == 1 and general_hits:
        return diagram_hits[0]
    if not diagram_hits and len(general_hits) == 1:
        return general_hits[0]
    return None


def execute_skill(ctx):
    """Dispatch review or agent skill."""
    skill = select_skill(ctx)
    if skill and skill.get('mode') == 'agent':
        from .skill_agent import execute_skill_agent
        return execute_skill_agent(ctx, skill)
    return _execute_review_skill(ctx, skill)


def _execute_review_skill(ctx, skill: dict[str, Any] | None):
    from .types import TurnMessage, TurnResult
    from .runtime import check_budget
    from request_scope import current_scope
    from er_generator import llm_settings, llm_chat, LLMError, LLMTimeoutError, LLMConnectionClosedError
    from token_usage import record_usage
    from .skill_review import REVIEW_PROMPT, parse_review, format_review
    from .streaming import review_delta, sink

    def result(text, status):
        return TurnResult(
            'product_tool',
            [TurnMessage('bot', text)],
            trace={
                'tool': 'skill.run',
                'skill': skill['id'] if skill else '',
                'version': skill['version'] if skill else '',
                'status': status,
                **({'error': status} if status in {'llm', 'no_match', 'shape'} else {}),
            },
        )

    from .locale_util import copy, reply_language_instruction, to_hant
    if not skill or not ctx.spec:
        return result(copy(
            ctx.locale,
            '请在对应图种打开草稿，并指定一个已启用的 Skill。',
            'Open a matching diagram draft and choose an enabled Skill.',
            ja='対応する図種の下書きを開き、有効な Skill を指定してください。',
        ), 'no_match')
    owner = current_scope.get().username
    package = installed_package(owner, skill['id'])
    if not package:
        return result(copy(
            ctx.locale,
            'Skill 已停用，请重新选择。',
            'That Skill is disabled. Choose another.',
            ja='Skill は無効です。別のものを選んでください。',
        ), 'no_match')
    check_budget()
    started = monotonic()
    lang_line = reply_language_instruction(ctx.locale)
    try:
        provider, model, key, url = llm_settings(role="review")
        reply = llm_chat(
            [{'role': 'user', 'content': json.dumps({
                'skill_instructions': package.instructions,
                'request': ctx.message,
                'draft': ctx.spec,
                'description': ctx.source_text,
            }, ensure_ascii=False)}],
            provider, model, key, url, timeout=85, stream=bool(sink.get()), on_usage=record_usage,
            on_delta=review_delta() if sink.get() else None,
            system_prompt=f'{REVIEW_PROMPT}\n{lang_line} Write finding message fields in that language; keep JSON keys and evidence quotes unchanged.',
        )
    except LLMError as error:
        reason = 'timeout' if isinstance(error, LLMTimeoutError) else 'connection_closed' if isinstance(error, LLMConnectionClosedError) else 'model_error'
        detail = str(error).strip()[:240]
        logger.warning('Skill review failed: reason=%s elapsed=%.1fs error=%s', reason, monotonic() - started, detail)
        message = {
            'timeout': copy(
                ctx.locale,
                'Skill 审查等待超时，请稍后重试。草稿未修改。',
                'Skill review timed out. Try again later. The draft was not changed.',
                ja='Skill レビューがタイムアウトしました。しばらくしてから再試行してください。下書きは変更されていません。',
            ),
            'connection_closed': copy(
                ctx.locale,
                'Skill 模型连接提前断开，请稍后重试。草稿未修改。',
                'Skill model connection closed early. Try again later. The draft was not changed.',
                ja='Skill モデル接続が途中で切断されました。しばらくしてから再試行してください。下書きは変更されていません。',
            ),
            'model_error': copy(
                ctx.locale,
                'Skill 未完成审查，请检查当前模型渠道后重试。草稿未修改。',
                'Skill review did not finish. Check the model channel and retry. The draft was not changed.',
                ja='Skill レビューが完了しませんでした。モデル経路を確認して再試行してください。下書きは変更されていません。',
            ),
        }[reason]
        if detail:
            message = f'{message}（{detail}）'
        outcome = result(message, 'llm')
        outcome.trace['failure_reason'] = reason
        outcome.trace['failure_detail'] = detail
        return outcome
    try:
        findings = parse_review(reply, ctx.spec, ctx.diagram_kind, ctx.source_text)
    except (ValueError, TypeError):
        logger.warning('Skill review failed: reason=invalid_format elapsed=%.1fs', monotonic() - started)
        return result(copy(
            ctx.locale,
            '模型审查结果格式不合要求，未采纳结论。请重试；草稿未修改。',
            'Review result format was invalid; nothing was applied. Retry; the draft was not changed.',
            ja='レビュー結果の形式が不正なため採用しませんでした。再試行してください。下書きは変更されていません。',
        ), 'shape')
    source_note = (
        copy(
            ctx.locale,
            '已参考生成时的业务原文；原文引用已校验，遗漏判断仍需人工核对。',
            'Generation source text was consulted; quotes were checked, but omission calls still need human review.',
            ja='生成時の業務原文を参照しました。引用は検証済みですが、欠落判定は人手確認が必要です。',
        )
        if ctx.source_text else
        copy(
            ctx.locale,
            '业务原文未提供，模型判断均按待确认处理。',
            'No source text was provided; model judgments are treated as needs-confirmation.',
            ja='業務原文が無いため、モデル判断はすべて要確認として扱います。',
        )
    )
    body = format_review(findings)
    if ctx.locale == 'zh-Hant':
        body = to_hant(body)
    footer = copy(
        ctx.locale,
        f'以上为审查建议，请核对；{source_note}草稿未修改。',
        f'These are review suggestions — please verify. {source_note} The draft was not changed.',
        ja=f'以上はレビュー提案です。確認してください。{source_note}下書きは変更されていません。',
    )
    outcome = result(f"{skill['name']} · {skill['version']}\n{body}\n{footer}", 'complete')
    outcome.trace['review_findings'] = [f.model_dump() for f in findings]
    outcome.trace['review_kind'] = ctx.diagram_kind
    return outcome
