import {
  FormEvent,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import BrandMark from './BrandMark'
import DiscoverySurvey from './DiscoverySurvey'
import SkillReviewCards from './SkillReviewCards'
import { readSkillFindings, type SkillReport } from '../assistantReview'
import AssistantSkills from './AssistantSkills'
import ModelAssistant, { type AssistantDraft } from './ModelAssistant'
import { useLocale } from '../LocaleContext'
import type { Locale } from '../locale'
import { assistantApiLocale, dateLocaleTag } from '../localeStrings'
import { buildCardinalityProposal } from '../assistantCardinality'
import { ApiError, applyAssistantChangeset, assistantRecords, assistantTurn, type AssistantBand, type AssistantRecord, type AssistantStep } from '../api'
import { erDraftFromSpec, opLabel, readChangeset, sequenceDraftFromSpec, useCaseDraftFromSpec, toggleOp, type Changeset } from '../assistantChangeset'
import type { SequenceSpecDraft, SpecDraft, UseCaseSpecDraft } from '../types'
import { asFlowSpec, type FlowSpec } from '../flowSpec'
import { apiUrl } from '../apiBase'
import { downloadBytes, safeFileName } from '../download'
import { toJsonSpec } from '../spec'
import { toSequenceJson } from '../sequenceSpec'
import { toUseCaseJson } from '../usecaseSpec'
import { buildRenamePlan, type EditPlan } from '../assistantEdits'
import { buildAttributePlan, buildDeleteAttributePlan } from '../assistantAttribute'
import { buildUseCaseLinkPlan, buildUseCaseNodePlan } from '../assistantUseCaseLink'
import { draftFromAppliedSpec } from '../assistantApplySpec'
import { ASSIST_POS_STORAGE_KEY } from '../brandStorage'

type AssistPos = { right: number; bottom: number }

function readAssistPos(): AssistPos | null {
  try {
    const raw = sessionStorage.getItem(ASSIST_POS_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as AssistPos
    if (typeof parsed?.right !== 'number' || typeof parsed?.bottom !== 'number') return null
    return clampAssistPos(parsed.right, parsed.bottom)
  } catch {
    return null
  }
}

function clampAssistPos(right: number, bottom: number): AssistPos {
  const maxRight = Math.max(8, window.innerWidth - 56)
  const maxBottom = Math.max(8, window.innerHeight - 56)
  return {
    right: Math.min(Math.max(right, 8), maxRight),
    bottom: Math.min(Math.max(bottom, 8), maxBottom),
  }
}

interface AiAssistantProps {
  reviewRequest?: { nonce: number; token?: string }
  onUsage: () => void
  onStart: () => void
  onSample: () => void
  onOpen: () => void
  open: boolean
  onOpenChange: (open: boolean) => void
  workbench?: AssistantDraft
  token?: string
  onLocate: (id: string) => void
  /** 欢迎页走「工作台」；工作台页改为「返回首页」 */
  variant?: 'welcome' | 'workbench'
  /** Agent 写入文稿后，打开顶栏文稿面板 */
  onPaperUpdated?: (paperId: string) => void
}

type Role = 'bot' | 'user'
type Proposal = NonNullable<ReturnType<typeof buildCardinalityProposal>>

interface AssistantArtifact {
  id: string
  filename: string
  download_url: string
}

interface Message {
  context?: string
  reasoning?: string
  reasoningMs?: number
  review?: SkillReport
  artifacts?: AssistantArtifact[]
  id: string
  role: Role
  text: string
  band?: AssistantBand
  topic?: string
  trace?: Record<string, unknown>
}

function ThinkingBlock({
  text,
  seconds,
  done,
  thinkingLabel,
  thoughtLabel,
}: {
  text: string
  seconds: number
  done: boolean
  thinkingLabel: (seconds: number) => string
  thoughtLabel: (seconds: number) => string
}) {
  return (
    <details className="ai-assist-think" open={!done}>
      <summary>
        <span className="ai-assist-think-label">{done ? thoughtLabel(seconds) : thinkingLabel(seconds)}</span>
        <span className="ai-assist-think-chevron" aria-hidden="true" />
      </summary>
      <div className="ai-assist-think-body">{text}</div>
    </details>
  )
}

/** 用例图 / 时序图共用的本地结构检查面板（与 ER 的 ModelAssistant 分离）。 */
function LocalStructureReview({
  title,
  ariaLabel,
  localRules,
  issues,
  emptyHint,
  okHint,
  hasContent,
  structError,
  structHint,
  locateLabel,
  onLocate,
  footerHint,
  skillsLabel,
  onOpenSkills,
}: {
  title: string
  ariaLabel: string
  localRules: string
  issues: AssistantDraft['issues']
  emptyHint: string
  okHint: string
  hasContent: boolean
  structError: string
  structHint: string
  locateLabel: string
  onLocate: (id: string) => void
  footerHint?: string
  skillsLabel?: string
  onOpenSkills?: () => void
}) {
  return (
    <section className="ai-review-panel" aria-label={ariaLabel}>
      <div className="ai-review-head">
        <strong>{title}</strong>
        <span className="ai-review-tag">{localRules}</span>
      </div>
      {issues.length ? (
        <ul className="ai-review-list">
          {issues.map((issue, index) => (
            <li key={index} className="ai-review-item">
              <span className={'ai-review-badge is-' + (issue.level === 'error' ? 'error' : 'hint')}>
                {issue.level === 'error' ? structError : structHint}
              </span>
              <span className="ai-review-message">{issue.message}</span>
              {issue.targetId ? (
                <button
                  type="button"
                  className="ai-skills-btn"
                  onClick={() => onLocate(issue.targetId!)}
                >
                  {locateLabel}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="ai-review-hint">{hasContent ? okHint : emptyHint}</p>
      )}
      {footerHint ? <p className="ai-review-hint">{footerHint}</p> : null}
      {skillsLabel && onOpenSkills ? (
        <button type="button" className="ai-skills-btn" onClick={onOpenSkills}>
          {skillsLabel}
        </button>
      ) : null}
    </section>
  )
}

let messageSeq = 0
function nextId() {
  messageSeq += 1
  return `m-${messageSeq}`
}

type RecordTone = 'ok' | 'warn' | 'fail'

const FAIL_STATUSES = new Set(['error', 'internal', 'timeout', 'llm', 'config', 'shape'])
const WARN_STATUSES = new Set([
  'auth', 'blocked', 'not_workbench', 'diagram_kind', 'no_relation', 'no_binary', 'busy', 'refused', 'no_match',
])

function toolSteps(steps: AssistantStep[]) {
  return steps.filter((step) => step.stage === 'tool' || step.stage === 'skill')
}

function stepTone(status: string): RecordTone {
  if (FAIL_STATUSES.has(status)) return 'fail'
  if (WARN_STATUSES.has(status)) return 'warn'
  return 'ok'
}

function recordTone(steps: AssistantStep[]): RecordTone {
  const statuses = toolSteps(steps).map((step) => step.status)
  if (statuses.some((status) => FAIL_STATUSES.has(status) || status === 'error')) return 'fail'
  if (statuses.some((status) => WARN_STATUSES.has(status))) return 'warn'
  return 'ok'
}

function recordElapsed(steps: AssistantStep[]) {
  if (!steps.length) return 0
  const last = steps[steps.length - 1]
  return last.startMs + last.durationMs
}

function formatRecordWhen(
  iso: string,
  locale: Locale,
  copy: {
    recordJustNow: string
    recordMinutesAgo: (n: number) => string
    recordHoursAgo: (n: number) => string
  },
) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const delta = Date.now() - date.getTime()
  if (delta >= 0 && delta < 60_000) return copy.recordJustNow
  if (delta >= 0 && delta < 3_600_000) return copy.recordMinutesAgo(Math.floor(delta / 60_000))
  if (delta >= 0 && delta < 86_400_000) return copy.recordHoursAgo(Math.floor(delta / 3_600_000))
  return date.toLocaleString(dateLocaleTag(locale), {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export default function AiAssistant({
  reviewRequest,
  onUsage,
  onStart,
  onSample,
  onOpen,
  open,
  onOpenChange,
  workbench,
  token,
  onLocate,
  variant = 'welcome',
  onPaperUpdated,
}: AiAssistantProps) {
  const { locale, app } = useLocale()
  const a = app.assistant
  const panelId = useId()
  const [view, setView] = useState<'chat' | 'review' | 'records' | 'skills'>('chat')
  const [records, setRecords] = useState<AssistantRecord[]>([])
  const [recordState, setRecordState] = useState<'loading' | 'ready' | 'error'>('ready')
  const [sessionRecords, setSessionRecords] = useState<AssistantRecord[]>([])
  const visibleRecords = token ? records : sessionRecords
  useEffect(() => {
    if (!open || view !== 'records' || !token) return
    const controller = new AbortController()
    setRecordState('loading')
    assistantRecords(token, controller.signal).then(items => {
      if (!controller.signal.aborted) { setRecords(items); setRecordState('ready') }
    }).catch(() => { if (!controller.signal.aborted) setRecordState('error') })
    return () => controller.abort()
  }, [open, view, token])
  const [checkRequest, setCheckRequest] = useState(0)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [streamPreview, setStreamPreview] = useState({ answer: '', reasoning: '', status: '' })
  const [thinkElapsed, setThinkElapsed] = useState(0)
  const thinkStartedAt = useRef(0)
  const turnRequest = useRef<AbortController | null>(null)
  useEffect(() => () => { turnRequest.current?.abort() }, [token, variant, workbench?.diagramKind])
  const [proposal, setProposal] = useState<Proposal>()
  const [choices, setChoices] = useState<Proposal[]>([])
  const [renameChoices, setEditChoices] = useState<EditPlan[]>([])
  const [renamePlan, setEditPlan] = useState<EditPlan>()
  const [renameUndo, setRenameUndo] = useState<EditPlan>()
  const [changeset, setChangeset] = useState<{ kind: 'flow' | 'er' | 'usecase' | 'sequence'; source: FlowSpec | SpecDraft | UseCaseSpecDraft | SequenceSpecDraft; data: Changeset; selected: Set<string> }>()
  const [flowUndo, setFlowUndo] = useState<
    | { kind: 'flow'; before: FlowSpec; after: FlowSpec }
    | { kind: 'er'; before: SpecDraft; after: SpecDraft }
    | { kind: 'usecase'; before: UseCaseSpecDraft; after: UseCaseSpecDraft }
    | { kind: 'sequence'; before: SequenceSpecDraft; after: SequenceSpecDraft }
  >()
  useEffect(() => {
    setProposal(undefined)
    setChoices([])
    setEditChoices([])
    setEditPlan(undefined)
    setRenameUndo(undefined)
    setChangeset(undefined)
    setFlowUndo(undefined)
  }, [variant, workbench?.diagramKind])
  const [messages, setMessages] = useState<Message[]>(() => [
    { id: nextId(), role: 'bot', text: a.greeting },
  ])
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originRight: number
    originBottom: number
    moved: boolean
  } | null>(null)
  const [pos, setPos] = useState<AssistPos | null>(() =>
    typeof window === 'undefined' ? null : readAssistPos(),
  )
  const [quickOpen, setQuickOpen] = useState(true)
  useEffect(() => {
    if (messages.length > 2) setQuickOpen(false)
  }, [messages.length])

  useEffect(() => {
    const onResize = () => setPos((current) => (current ? clampAssistPos(current.right, current.bottom) : current))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const shellStyle: CSSProperties | undefined = pos
    ? { right: pos.right, bottom: pos.bottom }
    : undefined

  const onFabPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    const node = event.currentTarget.closest('.ai-assist') as HTMLElement | null
    if (!node) return
    const rect = node.getBoundingClientRect()
    const originRight = window.innerWidth - rect.right
    const originBottom = window.innerHeight - rect.bottom
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originRight,
      originBottom,
      moved: false,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onFabPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && dx * dx + dy * dy < 25) return
    drag.moved = true
    const next = clampAssistPos(drag.originRight - dx, drag.originBottom - dy)
    setPos(next)
  }

  const finishFabPointer = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (!drag.moved) {
      onOpenChange(!open)
      return
    }
    setPos((current) => {
      if (!current) return current
      try {
        sessionStorage.setItem(ASSIST_POS_STORAGE_KEY, JSON.stringify(current))
      } catch {
        /* ignore quota / private mode */
      }
      return current
    })
  }

  // 欢迎页切语言时：若还在首句问候，跟着换成对应文案
  useEffect(() => {
    setMessages((prev) => {
      if (prev.length === 1 && prev[0].role === 'bot') {
        return [{ ...prev[0], text: a.greeting }]
      }
      return prev
    })
  }, [locale, a.greeting])

  useEffect(() => {
    if (!open || view !== 'chat') return
    const node = listRef.current
    if (node) node.scrollTop = node.scrollHeight
  }, [open, view, messages, busy, proposal, choices, renamePlan, renameChoices, renameUndo])

  useEffect(() => {
    if (open && view === 'chat') inputRef.current?.focus()
  }, [open, view])

  useEffect(() => {
    if (!busy || !streamPreview.reasoning || !thinkStartedAt.current) return
    const tick = () => setThinkElapsed(Math.max(0, Math.floor((Date.now() - thinkStartedAt.current) / 1000)))
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [busy, streamPreview.reasoning])

  const chatContext = variant === 'workbench' ? workbench?.diagramKind ?? 'er' : 'welcome'
  const push = (
    role: Role,
    text: string,
    band?: AssistantBand,
    extra?: { topic?: string; trace?: Record<string, unknown>; review?: SkillReport; reasoning?: string; reasoningMs?: number },
  ) => {
    setMessages((prev) => [
      ...prev,
      {
        id: nextId(),
        context: chatContext,
        role,
        text,
        band,
        topic: extra?.topic,
        trace: extra?.trace,
        review: extra?.review,
        reasoning: extra?.reasoning,
        reasoningMs: extra?.reasoningMs,
      },
    ])
  }

  const historyPayload = () =>
    messages
      .filter((item) => item.context === chatContext)
      .slice(-8)
      .map((item) => ({
        role: item.role,
        text: item.text.slice(0, 400),
        band: item.band,
        topic: item.topic,
      }))

  const traceBits = (trace?: Record<string, unknown>) => {
    if (!trace) return []
    const bits: string[] = []
    if (typeof trace.tool === 'string' && trace.tool) bits.push(a.traceTool(trace.tool))
    if (typeof trace.follow_up_of === 'string' && trace.follow_up_of) {
      bits.push(a.traceFollowUp(trace.follow_up_of))
    } else if (typeof trace.topic === 'string' && trace.topic) {
      bits.push(a.traceTopic(trace.topic))
    }
    if (typeof trace.url === 'string' && trace.url) bits.push(a.traceSource('Wikipedia'))
    else if (trace.fallback === 'model_brief') bits.push(a.traceSource('model'))
    return bits
  }

  const selectProposal = (planned: Proposal) => {
    setChoices([])
    if (planned.source !== workbench?.spec || variant !== 'workbench') {
      push('bot', a.cardinalityOutdated)
    } else if (planned.previous === planned.card) {
      push('bot', a.cardinalityAlreadySet(planned.target, planned.card))
    } else {
      setProposal(planned)
    }
  }

  const ask = async (text: string): Promise<boolean> => {
    const cleaned = text.trim()
    if (!cleaned || busy) return false
    const request = new AbortController()
    let reasoning = ''
    let thinkEndedAt = 0
    thinkStartedAt.current = 0
    setThinkElapsed(0)
    setStreamPreview({ answer: '', reasoning: '', status: '' })
    turnRequest.current = request
    push('user', cleaned)
    setDraft('')
    setProposal(undefined)
    setChoices([])
    setBusy(true)
    setEditChoices([])
    setEditPlan(undefined)
    setChangeset(undefined)
    try {
      const erDraft = variant === 'workbench' && workbench?.applyCardinality ? workbench.spec : undefined
      const kind = variant === 'workbench' ? workbench?.diagramKind ?? 'er' : 'er'
      const editKind = kind === 'usecase' || kind === 'er' || kind === 'sequence' ? kind : null
      const flowSource = kind === 'flow' ? workbench?.flowSpec : undefined
      const renameSource = variant === 'workbench' && editKind
        ? (editKind === 'usecase'
          ? workbench?.useCaseSpec
          : editKind === 'sequence'
            ? workbench?.sequenceSpec
            : workbench?.spec)
        : undefined
      const turnSpec = variant !== 'workbench' ? null : editKind === 'usecase' && workbench?.useCaseSpec
        ? toUseCaseJson(workbench.useCaseSpec)
        : editKind === 'sequence' && workbench?.sequenceSpec
          ? toSequenceJson(workbench.sequenceSpec)
          : erDraft
            ? toJsonSpec(erDraft)
            : null
      const turn = await assistantTurn({
        onEvent: event => {
          if (request.signal.aborted) return
          const text = typeof event.text === 'string' ? event.text : ''
          if (event.type === 'reasoning') {
            if (!thinkStartedAt.current) thinkStartedAt.current = Date.now()
            reasoning = (reasoning + text).slice(0, 16000)
            setStreamPreview(p => ({ ...p, reasoning }))
            return
          }
          if (event.type === 'answer') {
            if (thinkStartedAt.current && !thinkEndedAt) thinkEndedAt = Date.now()
            setStreamPreview(p => ({ ...p, answer: (p.answer + text).slice(0, 16000) }))
            return
          }
          setStreamPreview(p => ({ ...p, status: text }))
        },
        signal: request.signal,
        message: cleaned,
        source_text: variant === 'workbench' ? workbench?.sourceText ?? '' : '',
        surface: variant,
        locale: assistantApiLocale(locale),
        diagram_kind: flowSource ? 'flow' : editKind ?? 'er',
        spec: flowSource ?? turnSpec,
        token,
        history: historyPayload(),
      })
      if (request.signal.aborted) return true

      if (turn.actions.some((item) => item.type === 'open_review')) {
        if (turn.messages.length === 1) setView('review')
        if (workbench?.spec?.entities.length) setCheckRequest((previous) => previous + 1)
      }

      const steps = turn.trace?.steps
      if (Array.isArray(steps)) {
        const now = Date.now()
        setSessionRecords(items => [{ id: now, created: new Date(now).toISOString(), steps: steps as AssistantStep[] }, ...items].slice(0, 30))
      }
      const reasoningMs = reasoning && thinkStartedAt.current
        ? Math.max(0, (thinkEndedAt || Date.now()) - thinkStartedAt.current)
        : undefined
      for (const item of turn.messages) {
        const trace = item.trace ?? turn.trace
        const topic = typeof trace?.topic === 'string' ? trace.topic : undefined
        const findings = trace?.tool === 'skill.run' ? readSkillFindings(trace.review_findings) : null
        const review: SkillReport | undefined = findings && renameSource && editKind && trace?.review_kind === editKind
          && typeof trace.skill === 'string' && /^[a-z][a-z0-9-]{2,63}$/.test(trace.skill)
          ? { findings, source: renameSource, kind: editKind, sourceText: workbench?.sourceText ?? '', token, skillId: trace.skill } : undefined
        push('bot', item.text, item.band ?? turn.band, { topic, trace, review, reasoning, reasoningMs })
      }

      const paperAction = turn.actions.find(item => item.type === 'paper_updated')
      if (paperAction && paperAction.paper && typeof (paperAction.paper as { id?: string }).id === 'string') {
        onPaperUpdated?.((paperAction.paper as { id: string }).id)
      }

      const artifactAction = turn.actions.find(item => item.type === 'artifacts_ready')
      if (artifactAction && Array.isArray(artifactAction.artifacts)) {
        const items = (artifactAction.artifacts as AssistantArtifact[]).filter(
          (item) => item && typeof item.id === 'string' && typeof item.download_url === 'string',
        )
        if (items.length) {
          setMessages((prev) => {
            const next = [...prev]
            for (let index = next.length - 1; index >= 0; index -= 1) {
              if (next[index].role === 'bot') {
                next[index] = { ...next[index], artifacts: items }
                break
              }
            }
            return next
          })
        }
      }

      const useCaseSource = kind === 'usecase' && workbench?.applyRename ? workbench.useCaseSpec : undefined
      const sequenceSource = kind === 'sequence' && workbench?.applyRename ? workbench.sequenceSpec : undefined
      const changeSource = flowSource ?? useCaseSource ?? sequenceSource ?? (kind === 'er' && erDraft && workbench?.applyRename ? erDraft : undefined)
      const proposed = changeSource ? turn.actions.map(readChangeset).find(item => item !== null) : undefined
      const changeKind = flowSource ? 'flow' : useCaseSource ? 'usecase' : sequenceSource ? 'sequence' : 'er'
      if (changeSource && proposed && proposed.kind === changeKind) {
        setChangeset({ kind: proposed.kind, source: changeSource, data: proposed, selected: new Set(proposed.ops.map(op => op.id)) })
      }

      const applyAction = turn.actions.find(item => item.type === 'apply_spec')
      if (applyAction && renameSource && editKind && workbench?.applyRename
        && applyAction.diagram_kind === editKind) {
        const nextDraft = draftFromAppliedSpec(editKind, renameSource, applyAction.spec)
        const undoDraft = draftFromAppliedSpec(editKind, renameSource, applyAction.undo_spec)
        if (nextDraft) {
          const applied = await workbench.applyRename(renameSource, nextDraft, editKind)
          if (applied && undoDraft) {
            setRenameUndo({
              kind: editKind,
              source: nextDraft,
              draft: undoDraft,
              choice: {
                target: editKind === 'usecase' ? 'actor:0' : editKind === 'sequence' ? 'participant:0' : 'entity:0',
                oldName: a.skillAutoApplied,
                newName: applyAction.summary || a.skillAutoApplied,
              },
            })
          }
        }
      } else if (renameSource && editKind) {
        const plans = turn.actions.filter(item => ['rename', 'add_attribute', 'delete_attribute', 'usecase_link', 'usecase_node'].includes(item.type)).flatMap(item =>
          (item.choices ?? []).flatMap(choice => (item.type === 'usecase_node' ? buildUseCaseNodePlan(renameSource, choice)
            : item.type === 'usecase_link' ? buildUseCaseLinkPlan(renameSource, choice)
            : item.type === 'delete_attribute' ? buildDeleteAttributePlan(renameSource, choice)
            : item.type === 'add_attribute' ? buildAttributePlan(renameSource, choice) : buildRenamePlan(renameSource, choice, editKind)) ?? []))
        if (plans.length === 1) setEditPlan(plans[0])
        else setEditChoices(plans)
      }

      const erSource = variant === 'workbench' ? workbench?.spec : undefined
      if (turn.cardinality && erSource) {
        const planned = turn.cardinality.choices.flatMap(
          (choice) => buildCardinalityProposal(erSource, choice) ?? [],
        )
        if (planned.length > 1) setChoices(planned)
        else if (planned.length === 1) selectProposal(planned[0])
      }
    } catch (error) {
      if (request.signal.aborted || (error instanceof ApiError && error.kind === 'cancelled')) return true
      push('bot', error instanceof ApiError ? error.message : a.turnFailed, 'refuse')
    } finally {
      if (turnRequest.current === request) turnRequest.current = null
      setStreamPreview({ answer: '', reasoning: '', status: '' })
      setThinkElapsed(0)
      thinkStartedAt.current = 0
      setBusy(false)
    }
    return true
  }

  const handledReview = useRef<number>()
  useEffect(() => {
    if (!reviewRequest || handledReview.current === reviewRequest.nonce || !token ||
        reviewRequest.token !== token || !workbench || variant !== 'workbench' || busy) return
    const nonce = reviewRequest.nonce
    setView('chat')
    const skillId = workbench.diagramKind === 'usecase'
      ? 'uml-usecase-review'
      : workbench.diagramKind === 'sequence'
        ? 'uml-sequence-review'
        : 'er-design-review'
    void ask('/skill ' + skillId).then((started) => {
      if (started) handledReview.current = nonce
    })
  }, [reviewRequest?.nonce, busy, token, variant, workbench])

  const applyProposal = async () => {
    if (!proposal || !workbench?.applyCardinality || busy) return
    if (workbench.spec !== proposal.source || variant !== 'workbench') {
      setProposal(undefined)
      push('bot', a.cardinalityOutdated)
      return
    }
    setBusy(true)
    try {
      const applied = await workbench.applyCardinality(proposal.source, proposal.draft)
      push('bot', applied ? a.cardinalityApplied : a.cardinalityFailed, 'product_tool')
      if (applied) setProposal(undefined)
    } finally {
      setBusy(false)
    }
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    void ask(draft)
  }

  const applyRenamePlan = async (planned: EditPlan, undo = false) => {
    if (busy || !token || !workbench?.applyRename) return
    const current = planned.kind === 'sequence' ? workbench.sequenceSpec : planned.kind === 'usecase' ? workbench.useCaseSpec : workbench.spec
    if (variant !== 'workbench' || (workbench.diagramKind ?? 'er') !== planned.kind || current !== planned.source) {
      setEditPlan(undefined)
      setEditChoices([])
      setRenameUndo(undefined)
      push('bot', a.editStale)
      return
    }
    setBusy(true)
    try {
      const applied = await workbench.applyRename(planned.source, planned.draft, planned.kind)
      if (applied) {
        setEditPlan(undefined)
        setEditChoices([])
        setRenameUndo(undo ? undefined : { ...planned, source: planned.draft, draft: planned.source })
        push(
          'bot',
          undo
            ? a.editUndone
            : planned.operation === 'add_attribute'
              ? a.editAppliedAddAttr
              : planned.operation === 'delete_attribute'
                ? a.editAppliedDeleteAttr
                : planned.operation === 'add_actor' || planned.operation === 'add_usecase'
                  ? a.editAppliedNode
                  : planned.operation === 'add_link' || planned.operation === 'delete_link'
                    ? a.editAppliedLink
                    : a.editAppliedRename,
          'product_tool',
        )
      } else push('bot', a.editNotApplied)
    } finally { setBusy(false) }
  }

  const applyChangeset = async () => {
    if (!changeset || busy || !token) return
    const { kind, source, data, selected } = changeset
    const chosen = data.ops.filter(op => selected.has(op.id))
    if (!chosen.length) return
    const live = kind === 'flow' ? workbench?.flowSpec : kind === 'usecase' ? workbench?.useCaseSpec
      : kind === 'sequence' ? workbench?.sequenceSpec : workbench?.spec
    if (variant !== 'workbench' || live !== source) {
      setChangeset(undefined)
      push('bot', a.editStale)
      return
    }
    setBusy(true)
    try {
      const payload = kind === 'flow' ? source : kind === 'usecase' ? toUseCaseJson(source as UseCaseSpecDraft)
        : kind === 'sequence' ? toSequenceJson(source as SequenceSpecDraft) : toJsonSpec(source as SpecDraft)
      const raw = chosen.length === data.ops.length ? data.spec
        : await applyAssistantChangeset(token, kind, payload, chosen.map(({ op, args }) => ({ op, args })))
      setChangeset(undefined)
      if (kind === 'flow') {
        const next = asFlowSpec(raw)
        if (!next || !workbench?.applyFlow) throw new ApiError(a.editNotApplied, 'shape')
        if (!workbench.applyFlow(source as FlowSpec, next)) {
          push('bot', a.editStale)
          return
        }
        setFlowUndo({ kind: 'flow', before: source as FlowSpec, after: next })
      } else if (kind === 'usecase') {
        const next = useCaseDraftFromSpec(source as UseCaseSpecDraft, raw)
        if (!next || !workbench?.applyRename) throw new ApiError(a.editNotApplied, 'shape')
        if (!await workbench.applyRename(source as UseCaseSpecDraft, next, 'usecase')) {
          push('bot', a.editStale)
          return
        }
        setFlowUndo({ kind: 'usecase', before: source as UseCaseSpecDraft, after: next })
      } else if (kind === 'sequence') {
        const next = sequenceDraftFromSpec(source as SequenceSpecDraft, raw)
        if (!next || !workbench?.applyRename) throw new ApiError(a.editNotApplied, 'shape')
        if (!await workbench.applyRename(source as SequenceSpecDraft, next, 'sequence')) {
          push('bot', a.editStale)
          return
        }
        setFlowUndo({ kind: 'sequence', before: source as SequenceSpecDraft, after: next })
      } else {
        const next = erDraftFromSpec(source as SpecDraft, raw)
        if (!next || !workbench?.applyRename) throw new ApiError(a.editNotApplied, 'shape')
        if (!await workbench.applyRename(source as SpecDraft, next, 'er')) {
          push('bot', a.editStale)
          return
        }
        setFlowUndo({ kind: 'er', before: source as SpecDraft, after: next })
      }
      push('bot', a.flowChangesetApplied(chosen.length), 'product_tool')
    } catch (error) {
      push('bot', error instanceof ApiError ? error.message : a.editNotApplied, 'refuse')
    } finally {
      setBusy(false)
    }
  }

  const undoFlow = () => {
    if (!flowUndo || busy) return
    setFlowUndo(undefined)
    if (flowUndo.kind === 'flow') {
      if (!workbench?.applyFlow) return
      if (workbench.applyFlow(flowUndo.after, flowUndo.before)) push('bot', a.editUndone, 'product_tool')
      else push('bot', a.editStale)
      return
    }
    if (!workbench?.applyRename) return
    const kind = flowUndo.kind
    void workbench.applyRename(flowUndo.after, flowUndo.before, kind).then((ok) => {
      push('bot', ok ? a.editUndone : a.editStale, 'product_tool')
    })
  }

  const renameTargetLabel = (target: string) => {
    const [kind, index, , attr] = target.split(':')
    const labels: Record<string, string> = {
      entity: a.editEntity,
      relation: a.editRelation,
      participant: a.sequenceParticipant,
      message: a.sequenceMessage,
      actor: a.editActor,
      usecase: a.editUseCase,
    }
    return `${labels[kind] ?? ''} ${Number(index) + 1}${attr === undefined ? '' : ` / ${a.editAttribute} ${Number(attr) + 1}`}`
  }

  const editSummary = (plan: EditPlan) => {
    if (plan.operation === 'add_actor' || plan.operation === 'add_usecase') {
      const role =
        plan.operation === 'add_actor'
          ? ` (${plan.choice.actorKind === 'secondary' ? a.editSecondary : a.editPrimary})`
          : ''
      const kindLabel = plan.operation === 'add_actor' ? a.editActor : a.editUseCase
      return `${a.editAdd} ${kindLabel} ${plan.choice.newName}${role} ↔ ${plan.choice.oldName} (${a.editAutoLayout})`
    }
    if (plan.operation === 'add_link' || plan.operation === 'delete_link') {
      return `${plan.choice.oldName} ↔ ${plan.choice.newName}：${plan.operation === 'add_link' ? a.editLinkAdd : a.editLinkDelete}`
    }
    if (plan.operation === 'delete_attribute') {
      return `${renameTargetLabel(plan.choice.target)} ${plan.choice.owner}：${plan.choice.oldName} → ${a.editDelete}`
    }
    if (plan.operation === 'add_attribute') {
      return `${renameTargetLabel(plan.choice.target)} ${plan.choice.oldName}：+ ${plan.choice.newName} (${plan.choice.pk ? a.editPk : a.editNormalAttr})`
    }
    const position = plan.kind === 'sequence' ? renameTargetLabel(plan.choice.target) + ' · ' : ''
    return `${position}${plan.choice.owner ? `${plan.choice.owner} / ` : ''}${plan.choice.oldName} → ${plan.choice.newName}`
  }

  const editConfirmLabel = (plan: EditPlan) => {
    if (plan.operation === 'add_actor' || plan.operation === 'add_usecase') return a.editConfirmNode
    if (plan.operation === 'add_link' || plan.operation === 'delete_link') return a.editConfirmLink
    if (plan.operation === 'delete_attribute') return a.editConfirmDeleteAttr
    if (plan.operation === 'add_attribute') return a.editConfirmAddAttr
    return a.editConfirmRename
  }

  const editUndoLabel = (plan: EditPlan) => {
    if (plan.operation === 'add_actor' || plan.operation === 'add_usecase') return a.editUndoNode
    if (plan.operation === 'add_link' || plan.operation === 'delete_link') return a.editUndoLink
    if (plan.operation === 'delete_attribute') return a.editUndoDeleteAttr
    if (plan.operation === 'add_attribute') return a.editUndoAddAttr
    return a.editUndoRename
  }

  const bandLabel = (band?: AssistantBand) => {
    if (!band) return null
    return a.bandLabel[band]
  }

  return (
    <div
      className={
        'ai-assist' +
        (open ? ' is-open' : '') +
        (variant === 'workbench' ? ' is-workbench' : '') +
        (pos ? ' is-placed' : '')
      }
      style={shellStyle}
    >
      <div hidden={!open}>
        <section className="ai-assist-panel" id={panelId} aria-label={a.panelAria}>
          <header className="ai-assist-head">
            <div className="ai-assist-title">
              <BrandMark size={30} className="ai-assist-brand" />
              <div>
                <strong>{a.brand}</strong>
                <p>{a.subtitle}</p>
              </div>
            </div>
            <button
              type="button"
              className="ai-assist-close"
              aria-label={a.closeAria}
              onClick={() => onOpenChange(false)}
            >
              ×
            </button>
          </header>

          <div className="ai-assist-tabs" role="tablist" aria-label={a.tabsAria}>
            <button
              type="button"
              role="tab"
              className="ai-assist-tab"
              aria-selected={view === 'chat'}
              onClick={() => setView('chat')}
            >
              {a.tabChat}
            </button>
            <button
              type="button"
              role="tab"
              className="ai-assist-tab"
              aria-selected={view === 'review'}
              onClick={() => setView('review')}
            >
              {a.tabReview}
            </button>
            <button
              type="button"
              role="tab"
              className="ai-assist-tab"
              aria-selected={view === 'records'}
              onClick={() => setView('records')}
            >
              {a.tabRecords}
            </button>
            <button
              type="button"
              role="tab"
              className="ai-assist-tab"
              aria-selected={view === 'skills'}
              onClick={() => setView('skills')}
            >
              {a.tabSkills}
            </button>
          </div>

          {view === 'skills' && <div className="ai-assist-body">
            <AssistantSkills key={token ?? 'guest'} token={token} kind={variant === 'workbench' ? workbench?.diagramKind ?? 'er' : undefined}
              onRun={message => { if (!busy) { setView('chat'); void ask(message) } }} />
          </div>}
          <div className="ai-assist-body" hidden={view !== 'records'}>
            <div className="ai-assist-records">
              <div className="ai-assist-records-head">
                <p className="ai-assist-records-hint">
                  {a.recordsHint}
                  {!token ? ` ${a.recordsGuestHint}` : ''}
                </p>
                {visibleRecords.length > 0 && recordState === 'ready' ? (
                  <span className="ai-assist-records-count">{a.recordsCount(visibleRecords.length)}</span>
                ) : null}
              </div>
              {token && recordState === 'loading' ? (
                <p className="ai-assist-records-empty">{a.recordsLoading}</p>
              ) : token && recordState === 'error' ? (
                <p className="ai-assist-records-empty">{a.recordsError}</p>
              ) : visibleRecords.length === 0 ? (
                <p className="ai-assist-records-empty">{a.recordsEmpty}</p>
              ) : (
                <ul className="ai-assist-record-list">
                  {visibleRecords.map((record) => {
                    const tools = toolSteps(record.steps)
                    const labels = tools.length
                      ? tools.map((step) => a.recordTool[step.name] || step.name)
                      : [a.recordTool.preflight]
                    const tone = recordTone(record.steps)
                    const elapsed = recordElapsed(record.steps)
                    return (
                      <li key={record.id}>
                        <details className={'ai-assist-record is-' + tone} name="ai-assist-records">
                          <summary>
                            <span className="ai-assist-record-tone" aria-hidden="true" />
                            <span className="ai-assist-record-main">
                              <span className="ai-assist-record-title">
                                <span className="ai-assist-record-tools-text">
                                  {labels.join(' → ')}
                                </span>
                                {tools.length > 1 ? (
                                  <span className="ai-assist-record-tag">
                                    {record.steps.some((step) => step.stage === 'loop' || step.stage === 'skill')
                                      ? a.recordLoop
                                      : a.recordCombined}
                                  </span>
                                ) : null}
                              </span>
                              <span className="ai-assist-record-meta">
                                <span className={'ai-assist-record-outcome is-' + tone}>
                                  {a.recordOutcome[tone]}
                                </span>
                                <span>{formatRecordWhen(record.created, locale, a)}</span>
                                {elapsed > 0 ? <span>{a.recordDuration(elapsed)}</span> : null}
                              </span>
                            </span>
                            <span className="ai-assist-record-chevron" aria-hidden="true" />
                          </summary>
                          <ol className="ai-assist-record-steps">
                            {record.steps.map((step, index) => {
                              const rowTone = step.stage === 'tool' || step.stage === 'skill'
                                ? stepTone(step.status)
                                : 'ok'
                              return (
                                <li
                                  key={`${record.id}-${index}`}
                                  className={
                                    'ai-assist-record-step is-' + rowTone
                                    + (step.stage === 'tool' || step.stage === 'skill' ? ' is-tool' : ' is-quiet')
                                  }
                                >
                                  <span className="ai-assist-record-step-rail" aria-hidden="true" />
                                  <span className="ai-assist-record-step-body">
                                    <span className="ai-assist-record-step-top">
                                      <span className="ai-assist-record-step-stage">
                                        {a.recordStage[step.stage] || step.stage}
                                      </span>
                                      <span className="ai-assist-record-step-name">
                                        {a.recordTool[step.name] || step.name}
                                      </span>
                                    </span>
                                    <span className="ai-assist-record-step-bottom">
                                      <span className="ai-assist-record-step-status">
                                        {a.recordStatus[step.status] || step.status}
                                      </span>
                                      <span className="ai-assist-record-step-time">
                                        {a.recordDuration(step.durationMs)}
                                      </span>
                                    </span>
                                  </span>
                                </li>
                              )
                            })}
                          </ol>
                        </details>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>

          <div className="ai-assist-body" hidden={view !== 'review'}>
            <div className="ai-assist-review">
              {variant === 'welcome' ? (
                <section className="ai-review-panel" aria-label={a.reviewAria}>
                  <p className="ai-review-hint">{a.welcomeReviewHint}</p>
                  <div className="ai-assist-links">
                    <button type="button" className="ai-assist-link is-accent" onClick={onStart}>
                      {a.enterWorkbench}
                    </button>
                  </div>
                </section>
              ) : null}
              {variant === 'workbench' && workbench?.diagramKind === 'usecase' ? (
                <LocalStructureReview
                  title={a.usecaseReviewTitle}
                  ariaLabel={a.reviewAria}
                  localRules={a.localRules}
                  issues={workbench.issues}
                  emptyHint={a.usecaseReviewEmpty}
                  okHint={a.usecaseReviewOk}
                  hasContent={!!workbench.useCaseCount}
                  structError={a.structError}
                  structHint={a.structHint}
                  locateLabel={a.locate}
                  onLocate={onLocate}
                />
              ) : null}
              {variant === 'workbench' && workbench?.diagramKind === 'sequence' ? (
                <LocalStructureReview
                  title={a.sequenceReviewTitle}
                  ariaLabel={a.reviewAria}
                  localRules={a.localRules}
                  issues={workbench.issues}
                  emptyHint={a.sequenceReviewEmpty}
                  okHint={a.sequenceReviewOk}
                  hasContent={!!workbench.sequenceCount}
                  structError={a.structError}
                  structHint={a.structHint}
                  locateLabel={a.locate}
                  onLocate={onLocate}
                  footerHint={a.sequenceReviewHint}
                  skillsLabel={token && workbench.sequenceCount ? a.tabSkills : undefined}
                  onOpenSkills={token && workbench.sequenceCount ? () => setView('skills') : undefined}
                />
              ) : null}
              {variant === 'workbench' && workbench?.diagramKind === 'flow' ? (
                <section className="ai-review-panel" aria-label={a.reviewAria}>
                  <p className="ai-review-hint">{a.flowReviewHint}</p>
                </section>
              ) : null}
              {variant === 'workbench' && workbench?.spec && workbench.diagramKind !== 'usecase' && workbench.diagramKind !== 'sequence' ? (
                <ModelAssistant
                  key={token ?? ''}
                  {...workbench}
                  spec={workbench.spec}
                  token={token}
                  checkRequest={checkRequest}
                  onLocate={onLocate}
                />
              ) : null}
            </div>
          </div>

          <div className="ai-assist-body" hidden={view !== 'chat'}>
            <div className="ai-assist-messages" ref={listRef}>
              {messages.map((message) => (
                <div key={message.id} className={'ai-assist-bubble is-' + message.role}>
                  {message.role === 'bot' && message.band && (
                    <span className={'ai-assist-band is-' + message.band}>{bandLabel(message.band)}</span>
                  )}
                  {message.reasoning && (
                    <ThinkingBlock
                      text={message.reasoning}
                      seconds={Math.max(1, Math.round((message.reasoningMs ?? 1000) / 1000))}
                      done
                      thinkingLabel={a.thinking}
                      thoughtLabel={a.thought}
                    />
                  )}
                  {message.review ? <SkillReviewCards report={message.review} workbench={variant === 'workbench' ? workbench : undefined}
                    token={token} busy={busy} onLocate={workbench?.onLocate ?? onLocate}
                    onRecheck={() => void ask('/skill ' + message.review!.skillId)} />
                    : <div className="ai-assist-text">{message.text}</div>}
                  {message.artifacts?.length ? (
                    <ul className="ai-assist-artifacts">
                      {message.artifacts.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            className="ai-assist-link is-accent"
                            onClick={() => {
                              if (!token) return
                              void fetch(apiUrl(item.download_url), { headers: { Authorization: `Bearer ${token}` } })
                                .then(async (response) => {
                                  if (!response.ok) throw new Error(String(response.status))
                                  const blob = await response.blob()
                                  await downloadBytes(
                                    safeFileName(item.filename || item.id || 'artifact.bin'),
                                    new Uint8Array(await blob.arrayBuffer()),
                                    blob.type || 'application/octet-stream',
                                  )
                                })
                                .catch(() => undefined)
                            }}
                          >
                            {item.filename || item.id}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {message.trace?.tool === 'usage.explain' ? (
                    <button type="button" className="ai-skills-btn is-primary" onClick={onUsage}>
                      {a.viewUsage}
                    </button>
                  ) : null}
                  {message.trace?.tool === 'draft.open_review' && !message.trace.blocked ? (
                    <button type="button" className="ai-skills-btn" onClick={() => setView('review')}>
                      {a.tabReview}
                    </button>
                  ) : null}
                  {message.role === 'bot' && traceBits(message.trace).length > 0 && (
                    <div className="ai-assist-trace">
                      {traceBits(message.trace).map((bit) => (
                        <span key={bit}>{bit}</span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {choices.length > 0 ? (
                <div className="ai-assist-proposal">
                  <div className="ai-assist-proposal-head">
                    <strong>{a.cardinalityChooseRelation}</strong>
                  </div>
                  <div className="ai-assist-proposal-choices">
                    {choices.map((choice) => (
                      <button
                        type="button"
                        className="ai-skills-btn"
                        key={choice.relationIndex}
                        onClick={() => selectProposal(choice)}
                        disabled={busy}
                      >
                        {a.cardinalityChoice(choice.relationIndex + 1, choice.relation, choice.target, choice.previous)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {proposal ? (
                <div className="ai-assist-proposal">
                  <div className="ai-assist-proposal-head">
                    <strong>{a.editConfirmTitle}</strong>
                  </div>
                  <p className="ai-assist-proposal-body">
                    {a.cardinalityProposal(proposal.relation, proposal.target, proposal.previous, proposal.card)}
                  </p>
                  {!token ? <p className="ai-assist-proposal-note">{a.cardinalityLogin}</p> : null}
                  <div className="ai-skills-actions">
                    <button
                      type="button"
                      className="ai-skills-btn is-primary"
                      disabled={busy || !token}
                      onClick={() => void applyProposal()}
                    >
                      {a.cardinalityApply}
                    </button>
                    <button
                      type="button"
                      className="ai-skills-btn"
                      disabled={busy}
                      onClick={() => setProposal(undefined)}
                    >
                      {a.cardinalityCancel}
                    </button>
                  </div>
                </div>
              ) : null}
              {renameChoices.length > 0 ? (
                <div className="ai-assist-proposal">
                  <div className="ai-assist-proposal-head">
                    <strong>{a.editChooseTarget}</strong>
                  </div>
                  <div className="ai-assist-proposal-choices">
                    {renameChoices.map((plan) => (
                      <button
                        type="button"
                        className="ai-skills-btn"
                        key={plan.choice.target}
                        disabled={busy}
                        onClick={() => {
                          setEditPlan(plan)
                          setEditChoices([])
                        }}
                      >
                        {editSummary(plan)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {renamePlan ? (
                <div className="ai-assist-proposal">
                  <div className="ai-assist-proposal-head">
                    <strong>{a.editConfirmTitle}</strong>
                  </div>
                  <p className="ai-assist-proposal-body">{editSummary(renamePlan)}</p>
                  <div className="ai-skills-actions">
                    <button
                      type="button"
                      className="ai-skills-btn is-primary"
                      disabled={busy || !token}
                      onClick={() => void applyRenamePlan(renamePlan)}
                    >
                      {editConfirmLabel(renamePlan)}
                    </button>
                    <button
                      type="button"
                      className="ai-skills-btn"
                      disabled={busy}
                      onClick={() => setEditPlan(undefined)}
                    >
                      {a.cardinalityCancel}
                    </button>
                  </div>
                </div>
              ) : null}
              {renameUndo ? (
                <div className="ai-assist-proposal is-undo">
                  <div className="ai-skills-actions">
                    <button
                      type="button"
                      className="ai-skills-btn"
                      disabled={busy || !token}
                      onClick={() => void applyRenamePlan(renameUndo, true)}
                    >
                      {editUndoLabel(renameUndo)}
                    </button>
                  </div>
                </div>
              ) : null}
              {changeset ? (
                <div className="ai-assist-proposal">
                  <div className="ai-assist-proposal-head">
                    <strong>{a.flowChangesetTitle}</strong>
                  </div>
                  <ul className="ai-assist-changeset">
                    {changeset.data.ops.map((op) => (
                      <li key={op.id}>
                        <label>
                          <input
                            type="checkbox"
                            checked={changeset.selected.has(op.id)}
                            disabled={busy}
                            onChange={(event) => {
                              const on = event.target.checked
                              setChangeset((current) => current && {
                                ...current,
                                selected: toggleOp(current.data.ops, current.selected, op.id, on),
                              })
                            }}
                          />
                          <span>{opLabel(op, locale)}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                  {changeset.data.ops.some((op) => op.dependsOn.length) ? (
                    <p className="ai-assist-proposal-note">{a.flowChangesetDepends}</p>
                  ) : null}
                  <div className="ai-skills-actions">
                    <button
                      type="button"
                      className="ai-skills-btn is-primary"
                      disabled={busy || !token || !changeset.selected.size}
                      onClick={() => void applyChangeset()}
                    >
                      {a.flowChangesetApply(changeset.selected.size)}
                    </button>
                    <button
                      type="button"
                      className="ai-skills-btn"
                      disabled={busy}
                      onClick={() => setChangeset(undefined)}
                    >
                      {a.cardinalityCancel}
                    </button>
                  </div>
                </div>
              ) : null}
              {flowUndo ? (
                <div className="ai-assist-proposal is-undo">
                  <div className="ai-skills-actions">
                    <button type="button" className="ai-skills-btn" disabled={busy} onClick={undoFlow}>
                      {a.flowUndo}
                    </button>
                  </div>
                </div>
              ) : null}
              {busy && <div className="ai-assist-bubble is-bot" aria-live="polite">
                {streamPreview.reasoning && (
                  <ThinkingBlock
                    text={streamPreview.reasoning}
                    seconds={thinkElapsed}
                    done={false}
                    thinkingLabel={a.thinking}
                    thoughtLabel={a.thought}
                  />
                )}
                <p>{streamPreview.answer ? '生成中，尚未校验；以最终结果为准。' : streamPreview.status || a.typing}</p>
                {streamPreview.answer && <div className="ai-assist-text">{streamPreview.answer}</div>}
              </div>}
            </div>

            <div className="ai-assist-quick-bar">
              <button
                type="button"
                className={'ai-assist-quick-toggle' + (quickOpen ? ' is-open' : '')}
                aria-expanded={quickOpen}
                onClick={() => setQuickOpen((open) => !open)}
              >
                {quickOpen ? a.hideQuick : a.showQuick}
              </button>
              {quickOpen ? (
                <div className="ai-assist-quick" aria-label={a.quickAria}>
                  {a.quick.map((item) => (
                    <button
                      key={item}
                      type="button"
                      className="ai-assist-chip"
                      onClick={() => void ask(item)}
                      disabled={busy}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="ai-assist-composer">
              <form className="ai-assist-form" onSubmit={onSubmit}>
                <input
                  ref={inputRef}
                  className="input"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder={a.placeholder}
                  aria-label={a.askAria}
                  maxLength={200}
                  disabled={busy}
                />
                {busy && turnRequest.current ? (
                  <button type="button" className="btn" onClick={() => turnRequest.current?.abort()}>
                    {a.stop}
                  </button>
                ) : (
                  <button type="submit" className="btn btn-primary" disabled={busy || !draft.trim()}>
                    {a.send}
                  </button>
                )}
              </form>
              {variant === 'welcome' ? (
                <div className="ai-assist-links">
                  <button type="button" className="ai-assist-link is-accent" onClick={onStart}>
                    {a.startDrawing}
                  </button>
                  <span className="ai-assist-dot" aria-hidden="true" />
                  <button type="button" className="ai-assist-link" onClick={onSample}>
                    {a.trySample}
                  </button>
                  <span className="ai-assist-dot" aria-hidden="true" />
                  <button type="button" className="ai-assist-link" onClick={onOpen}>
                    {a.workbench}
                  </button>
                </div>
              ) : (
                <details className="ai-assist-more">
                  <summary>{a.moreActions}</summary>
                  <div className="ai-assist-links">
                    <button type="button" className="ai-assist-link is-accent" onClick={onStart}>
                      {a.goDescribe}
                    </button>
                    <span className="ai-assist-dot" aria-hidden="true" />
                    <button type="button" className="ai-assist-link" onClick={onSample}>
                      {a.loadSample}
                    </button>
                    <span className="ai-assist-dot" aria-hidden="true" />
                    <button type="button" className="ai-assist-link" onClick={onOpen}>
                      {a.backHome}
                    </button>
                  </div>
                </details>
              )}
            </div>
          </div>
        </section>
      </div>

      {variant === 'welcome' ? <DiscoverySurvey assistantOpen={open} token={token} /> : null}

      <button
        type="button"
        className="ai-assist-fab"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? a.closeAria : a.openAria}
        title={a.dragHint}
        onPointerDown={onFabPointerDown}
        onPointerMove={onFabPointerMove}
        onPointerUp={finishFabPointer}
        onPointerCancel={finishFabPointer}
        data-testid="ai-assistant"
      >
        <span className="ai-assist-fab-glow" aria-hidden="true" />
        {open ? (
          <span className="ai-assist-fab-icon is-close" aria-hidden="true">
            ×
          </span>
        ) : (
          <BrandMark size={28} className="ai-assist-fab-brand" />
        )}
        <span className="ai-assist-fab-label">{open ? a.close : a.brand}</span>
      </button>
    </div>
  )
}
