"""Multi-step Skill Agent loop: general guidance, product tools, sandbox.exec."""
from __future__ import annotations

import copy
import json
import logging
import re
from time import monotonic
from typing import Any

from request_scope import current_scope

from . import artifacts, lit_fetch, paper_tools, skill_apply, skill_ref_tools, skill_store
from .catalog import CATALOG
from .runtime import TurnStopped, check_budget, current_budget
from .skill_package import (
    AGENT_LIT_TOOLS,
    AGENT_PAPER_TOOLS,
    AGENT_PRODUCT_TOOLS,
    AGENT_REF_TOOLS,
    ALLOWED_AGENT_TOOLS,
)
from .types import TurnContext, TurnMessage, TurnResult

logger = logging.getLogger(__name__)

MAX_AGENT_STEPS = 8
_JSON_RE = re.compile(r'\{[\s\S]*\}')

AGENT_SYSTEM = """你是 Skill Agent。只能回复一个 JSON 对象，不要 Markdown。
格式：{"tool":"<工具名>","args":{...}}
结束时：{"tool":"finish","args":{"summary":"一句话总结"}}
规则：
- 只能使用允许的工具列表中的名称。
- 写论文/大纲用 paper.create / paper.write / paper.append / paper.open / paper.list；正文写入文稿工作台，不要只放在 summary。
- 需要写作规范/模板时先 skill.list_references，再 skill.read_reference 读取相关 references/ 文件；不要一次读全库。
- 本平台交付物：文稿（Markdown/Word 导出）、artifacts（sandbox 写入 /work/out/ 的 docx/pptx/图片）。禁止假设 Windows COM、本机 PowerPoint、本机 MATLAB 或宿主机路径。
- 无图草稿时不要调用 draft.*；可用 paper.*、skill.*、sandbox.exec / lit.fetch（若授权）和 finish。
- 草稿类工具会由服务端自动写入图草稿。
- sandbox.exec 的 args 须含 script（scripts/ 或 references/**/scripts/ 下白名单路径），可选 interpreter、args；脚本把产物写到 out/。
- lit.fetch 仅在授权时可用，且只能访问白名单文献 API；不要编造 DOI/结果。
- 完成目标后尽快 finish。
"""


def execute_skill_agent(ctx: TurnContext, skill: dict[str, Any]) -> TurnResult:
    from er_generator import llm_settings, llm_chat, LLMError, LLMTimeoutError, LLMConnectionClosedError
    from llm_providers import apply_active_to_environ
    from request_limits import BusyError
    from token_usage import record_usage

    def fail(text: str, status: str) -> TurnResult:
        return TurnResult(
            'product_tool',
            [TurnMessage('bot', text)],
            trace={
                'tool': 'skill.agent',
                'skill': skill.get('id', '') if skill else '',
                'version': skill.get('version', '') if skill else '',
                'status': status,
                'mode': 'agent',
            },
        )

    from .locale_util import copy as locale_copy
    if not skill:
        return fail(locale_copy(
            ctx.locale,
            '请指定一个已启用的 Agent Skill。',
            'Choose an enabled Agent Skill.',
            ja='有効な Agent Skill を指定してください。',
        ), 'no_match')
    owner = current_scope.get().username if current_scope.get() else None
    if not owner:
        return fail(locale_copy(
            ctx.locale,
            '请先登录后再使用 Agent Skill。',
            'Sign in before using Agent Skills.',
            ja='Agent Skill を使う前にログインしてください。',
        ), 'auth')
    package = skill_store.installed_package(owner, skill['id'])
    if not package or not next(
        (s for s in skill_store.list_skills(owner) if s['id'] == skill['id'] and s['enabled']),
        None,
    ):
        return fail(locale_copy(
            ctx.locale,
            'Skill 已停用，请重新选择。',
            'That Skill is disabled. Choose another.',
            ja='Skill は無効です。別のものを選んでください。',
        ), 'no_match')
    if package.diagram_kind and package.diagram_kind != ctx.diagram_kind and ctx.spec:
        return fail(locale_copy(
            ctx.locale,
            '当前草稿图种与 Skill 不匹配。',
            'The current diagram kind does not match this Skill.',
            ja='現在の下書きの図種がこの Skill と一致しません。',
        ), 'kind')

    has_draft = bool(ctx.spec) and ctx.surface == 'workbench'
    allowed = _allowed_tools(package, ctx, has_draft=has_draft)
    working = copy.deepcopy(ctx.spec) if has_draft else None
    undo_snapshot = copy.deepcopy(ctx.spec) if has_draft else None
    applied = False
    apply_summaries: list[str] = []
    paper_updated: dict[str, Any] | None = None
    paper_summaries: list[str] = []
    saved_artifacts: list[dict[str, Any]] = []
    agent_trace: list[dict[str, Any]] = []
    started = monotonic()
    stop_status = 'complete'

    budget = current_budget.get()
    if budget is not None:
        budget.max_model_calls = max(budget.max_model_calls, MAX_AGENT_STEPS + 1)

    observations: list[dict[str, Any]] = []
    summary = ''

    try:
        apply_active_to_environ()
        provider, model, key, url = llm_settings()
    except Exception:
        return fail('未配置可用模型渠道，无法运行 Agent Skill。请先在 API 平台启用渠道。', 'llm')

    for step in range(MAX_AGENT_STEPS):
        try:
            check_budget()
        except TurnStopped as stopped:
            summary = summary or f'Agent 因预算停止（{stopped.reason}）。'
            stop_status = 'budget'
            break
        payload = {
            'skill_id': package.id,
            'skill_instructions': package.instructions,
            'allowed_tools': sorted(allowed),
            'request': ctx.message,
            'draft': working,
            'has_draft': has_draft,
            'diagram_kind': ctx.diagram_kind if has_draft else None,
            'surface': ctx.surface,
            'description': ctx.source_text,
            'step': step + 1,
            'max_steps': MAX_AGENT_STEPS,
            'observations': observations[-4:],
            'entrypoints': [{'path': e.path, 'runtime': e.runtime} for e in package.entrypoints],
        }
        try:
            try:
                remaining = budget.remaining() if budget else 45
            except TurnStopped as stopped:
                summary = summary or f'Agent 因预算停止（{stopped.reason}）。'
                stop_status = 'budget'
                break
            reply = llm_chat(
                [{'role': 'user', 'content': json.dumps(payload, ensure_ascii=False)}],
                provider, model, key, url,
                timeout=min(45, max(8, remaining)),
                stream=False,
                on_usage=record_usage,
                system_prompt=AGENT_SYSTEM,
            )
        except BusyError as error:
            detail = str(error).strip() or '模型任务繁忙'
            logger.warning('Skill agent LLM busy: step=%s error=%s', step, detail)
            summary = f'Agent 未能调用模型：{detail}。请稍后重试。'
            stop_status = 'llm'
            agent_trace.append({'step': step + 1, 'tool': '_llm', 'ok': False, 'error': 'busy'})
            break
        except LLMError as error:
            reason = (
                'timeout' if isinstance(error, LLMTimeoutError)
                else 'connection_closed' if isinstance(error, LLMConnectionClosedError)
                else 'model_error'
            )
            detail = str(error).strip()[:240]
            logger.warning('Skill agent LLM failed: reason=%s step=%s error=%s', reason, step, detail)
            if not summary:
                base = {
                    'timeout': 'Agent 等待模型超时，已停止。',
                    'connection_closed': 'Agent 模型连接断开，已停止。',
                    'model_error': 'Agent 模型调用失败，已停止。',
                }[reason]
                summary = f'{base}{(" " + detail) if detail else ""} 请检查当前模型渠道后重试。'
            stop_status = 'llm'
            agent_trace.append({'step': step + 1, 'tool': '_llm', 'ok': False, 'error': reason, 'detail': detail})
            break

        call = _parse_tool_call(reply)
        if call is None:
            agent_trace.append({'step': step + 1, 'tool': '_parse', 'ok': False, 'error': 'invalid_json'})
            observations.append({'error': '上次回复不是合法 JSON tool call，请只输出一个 JSON 对象。'})
            continue

        tool = call['tool']
        args = call['args']
        if tool not in allowed and tool != 'finish':
            agent_trace.append({'step': step + 1, 'tool': tool, 'ok': False, 'error': 'not_allowed'})
            observations.append({'error': f'工具未授权：{tool}', 'allowed': sorted(allowed)})
            continue

        if tool == 'finish':
            summary = str(args.get('summary') or '已完成。').strip()[:4000] or '已完成。'
            agent_trace.append({'step': step + 1, 'tool': 'finish', 'ok': True, 'summary': summary[:500]})
            break

        if tool == 'sandbox.exec':
            try:
                from . import sandbox
                result = sandbox.run_exec(
                    account_id=owner,
                    skill_id=package.id,
                    script=str(args.get('script') or args.get('path') or ''),
                    interpreter=str(args.get('interpreter') or args.get('runtime') or 'sh'),
                    args=list(args.get('args') or []) if isinstance(args.get('args'), list) else [],
                )
                stored = _persist_sandbox_artifacts(owner, package.id, result)
                if stored:
                    saved_artifacts.extend(stored)
                agent_trace.append({
                    'step': step + 1,
                    'tool': tool,
                    'ok': result.get('ok'),
                    'exit_code': result.get('exit_code'),
                    'artifacts': len(stored),
                })
                observations.append({
                    'tool': tool,
                    'result': _sandbox_observation(result, stored),
                })
            except Exception as error:
                msg = str(error)[:400]
                agent_trace.append({'step': step + 1, 'tool': tool, 'ok': False, 'error': msg})
                observations.append({'tool': tool, 'error': msg})
            continue

        if tool in AGENT_REF_TOOLS:
            try:
                result = skill_ref_tools.run_ref_tool(owner, package.id, tool, args)
                agent_trace.append({'step': step + 1, 'tool': tool, 'ok': True})
                observations.append({'tool': tool, 'result': result})
            except Exception as error:
                msg = str(error)[:400]
                agent_trace.append({'step': step + 1, 'tool': tool, 'ok': False, 'error': msg})
                observations.append({'tool': tool, 'error': msg})
            continue

        if tool in AGENT_LIT_TOOLS:
            if not package.permissions.network:
                agent_trace.append({'step': step + 1, 'tool': tool, 'ok': False, 'error': 'network_denied'})
                observations.append({'tool': tool, 'error': '该技能未授权 lit.fetch / network'})
                continue
            try:
                result = lit_fetch.run_lit_fetch(args)
                agent_trace.append({'step': step + 1, 'tool': tool, 'ok': True})
                observations.append({'tool': tool, 'result': {
                    'ok': result.get('ok'),
                    'url': result.get('url'),
                    'host': result.get('host'),
                    'truncated': result.get('truncated'),
                    'text': str(result.get('text') or '')[:4000],
                }})
            except Exception as error:
                msg = str(error)[:400]
                agent_trace.append({'step': step + 1, 'tool': tool, 'ok': False, 'error': msg})
                observations.append({'tool': tool, 'error': msg})
            continue

        if tool in AGENT_PAPER_TOOLS:
            try:
                result = paper_tools.run_paper_tool(owner, tool, args)
                agent_trace.append({'step': step + 1, 'tool': tool, 'ok': True})
                observations.append({'tool': tool, 'result': _paper_observation(result)})
                if result.get('updated') and isinstance(result.get('paper'), dict):
                    paper_updated = result['paper']
                    paper_summaries.append(f"{tool} → {result['paper'].get('title') or result['paper'].get('id')}")
            except Exception as error:
                msg = str(error)[:400]
                agent_trace.append({'step': step + 1, 'tool': tool, 'ok': False, 'error': msg})
                observations.append({'tool': tool, 'error': msg})
            continue

        if tool in AGENT_PRODUCT_TOOLS:
            if not has_draft or working is None:
                agent_trace.append({'step': step + 1, 'tool': tool, 'ok': False, 'error': 'no_draft'})
                observations.append({'tool': tool, 'error': '当前无工作台草稿，无法改图。请 finish 用文字回答。'})
                continue
            if tool == 'draft.open_review':
                agent_trace.append({'step': step + 1, 'tool': tool, 'ok': True})
                observations.append({'tool': tool, 'note': 'review_opened'})
                continue
            try:
                working, note = skill_apply.apply_tool(ctx.diagram_kind, working, tool, args)
                applied = True
                apply_summaries.append(note)
                agent_trace.append({'step': step + 1, 'tool': tool, 'ok': True, 'apply': note})
                observations.append({'tool': tool, 'applied': note, 'draft': working})
            except ValueError as error:
                msg = str(error)[:400]
                agent_trace.append({'step': step + 1, 'tool': tool, 'ok': False, 'error': msg})
                observations.append({'tool': tool, 'error': msg})
            continue

        agent_trace.append({'step': step + 1, 'tool': tool, 'ok': False, 'error': 'unsupported'})
        observations.append({'error': f'不支持的工具：{tool}'})
    else:
        summary = summary or '已达最大步数，Agent 停止。'

    if not summary:
        if paper_summaries:
            summary = '已更新文稿。'
        elif apply_summaries:
            summary = '已自动修改草稿。'
        else:
            summary = 'Agent 已结束。'

    lines = [f"{package.name} · {package.version}（Agent）", summary]
    if paper_summaries:
        lines.append('文稿：' + '；'.join(paper_summaries[:8]))
        lines.append('可在顶栏「文稿」工作台继续编辑或下载 Markdown / Word。')
    if saved_artifacts:
        lines.append('生成物：')
        for item in saved_artifacts[:8]:
            lines.append(f"- {item.get('filename')} → {item.get('download_url')}")
    if apply_summaries:
        lines.append('已自动修改：' + '；'.join(apply_summaries[:12]))
        lines.append('可在助手中撤销最近一次自动落库。')
    text = '\n'.join(lines)

    actions: list[dict[str, Any]] = []
    if applied and working is not None and undo_snapshot is not None:
        actions.append({
            'type': 'apply_spec',
            'diagram_kind': ctx.diagram_kind,
            'spec': working,
            'undo_spec': undo_snapshot,
            'summary': '；'.join(apply_summaries[:12]),
        })
    if paper_updated:
        actions.append({
            'type': 'paper_updated',
            'paper': paper_updated,
            'summary': '；'.join(paper_summaries[:8]),
        })
    if saved_artifacts:
        actions.append({
            'type': 'artifacts_ready',
            'artifacts': saved_artifacts,
            'summary': f'{len(saved_artifacts)} 个生成物',
        })

    return TurnResult(
        'product_tool',
        [TurnMessage('bot', text)],
        actions=actions,
        trace={
            'tool': 'skill.agent',
            'skill': package.id,
            'version': package.version,
            'status': stop_status,
            'mode': 'agent',
            'general': package.diagram_kind is None,
            'auto_applied': applied,
            'paper_updated': bool(paper_updated),
            'artifacts': len(saved_artifacts),
            'agent_steps': agent_trace,
            'elapsed_ms': int((monotonic() - started) * 1000),
        },
    )


def _persist_sandbox_artifacts(owner: str, skill_id: str, result: dict[str, Any]) -> list[dict[str, Any]]:
    saved: list[dict[str, Any]] = []
    for item in result.get('artifacts') or []:
        content = item.get('content')
        if not isinstance(content, (bytes, bytearray)):
            continue
        try:
            meta = artifacts.save_artifact(
                owner,
                skill_id=skill_id,
                filename=str(item.get('path') or 'artifact.bin').replace('\\', '/').split('/')[-1],
                content=bytes(content),
            )
            saved.append(meta)
        except Exception as error:
            logger.warning('artifact save failed: %s', error)
    return saved


def _sandbox_observation(result: dict[str, Any], stored: list[dict[str, Any]]) -> dict[str, Any]:
    slim_artifacts = []
    for item in result.get('artifacts') or []:
        slim_artifacts.append({
            'path': item.get('path'),
            'bytes': item.get('bytes'),
            'preview': item.get('preview') or '',
            'stored': bool(item.get('content')),
        })
    return {
        'ok': result.get('ok'),
        'exit_code': result.get('exit_code'),
        'stdout': result.get('stdout'),
        'stderr': result.get('stderr'),
        'elapsed_ms': result.get('elapsed_ms'),
        'script': result.get('script'),
        'network': result.get('network'),
        'artifacts': slim_artifacts,
        'downloads': stored,
    }


def _paper_observation(result: dict[str, Any]) -> dict[str, Any]:
    paper = result.get('paper')
    if isinstance(paper, dict):
        body = paper.get('body') or ''
        return {
            'ok': result.get('ok'),
            'updated': result.get('updated'),
            'paper': {
                'id': paper.get('id'),
                'title': paper.get('title'),
                'chars': len(body),
                'preview': body[:1200],
                'updated_at': paper.get('updated_at'),
            },
        }
    return {'ok': result.get('ok'), 'papers': result.get('papers')}


def _product_tools_for_kind(kind: str | None) -> set[str]:
    if not kind:
        return set()
    return {
        name for name in AGENT_PRODUCT_TOOLS
        if (tool := CATALOG.get(name)) is not None and (not tool.kinds or kind in tool.kinds)
    }


def _allowed_tools(package, ctx: TurnContext, *, has_draft: bool) -> set[str]:
    declared = [name for name in (package.tools or []) if name in ALLOWED_AGENT_TOOLS]
    allowed: set[str] = {'finish'}
    if package.permissions.exec or 'sandbox.exec' in declared:
        allowed.add('sandbox.exec')

    declared_paper = {name for name in declared if name in AGENT_PAPER_TOOLS}
    if declared_paper:
        allowed |= declared_paper
    else:
        # General / empty whitelist agents get paper tools by default.
        if package.diagram_kind is None or not declared:
            allowed |= set(AGENT_PAPER_TOOLS)

    declared_ref = {name for name in declared if name in AGENT_REF_TOOLS}
    if declared_ref:
        allowed |= declared_ref
    else:
        if package.diagram_kind is None or not declared:
            allowed |= set(AGENT_REF_TOOLS)

    if package.permissions.network or any(name in AGENT_LIT_TOOLS for name in declared):
        if package.permissions.network:
            allowed |= set(AGENT_LIT_TOOLS)

    context_product = _product_tools_for_kind(ctx.diagram_kind) if has_draft else set()
    if declared:
        declared_product = {name for name in declared if name in AGENT_PRODUCT_TOOLS}
        if declared_product:
            allowed |= (declared_product & context_product) if has_draft else set()
        if has_draft and not declared_product and package.diagram_kind is None:
            allowed |= context_product
        if has_draft and package.diagram_kind and not declared_product:
            allowed |= context_product
    else:
        if has_draft:
            if package.diagram_kind is None or package.diagram_kind == ctx.diagram_kind:
                allowed |= context_product
    return allowed


def _parse_tool_call(reply: str) -> dict[str, Any] | None:
    if not isinstance(reply, str):
        return None
    text = reply.strip()
    if text.startswith('```'):
        text = re.sub(r'^```(?:json)?\s*', '', text)
        text = re.sub(r'\s*```$', '', text)
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        match = _JSON_RE.search(text)
        if not match:
            return None
        try:
            data = json.loads(match.group(0))
        except json.JSONDecodeError:
            return None
    if not isinstance(data, dict):
        return None
    tool = data.get('tool') or data.get('name')
    if not isinstance(tool, str) or not tool.strip():
        return None
    args = data.get('args') or data.get('arguments') or data.get('parameters') or {}
    if not isinstance(args, dict):
        args = {}
    return {'tool': tool.strip(), 'args': args}
