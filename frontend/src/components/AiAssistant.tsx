import {
  FormEvent,
  useEffect,
  useId,
  useLayoutEffect,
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
import { ApiError, applyAssistantChangeset, assistantDraftPending, assistantDraftPendingClear, assistantJobResume, assistantJobStop, assistantJobStream, assistantJobs, assistantRecords, assistantSession, assistantSessionDelete, assistantSessionFork, assistantSessionMark, assistantSessionSave, assistantSessions, assistantTokenCreate, assistantTokenRevoke, assistantTokens, assistantTurn, type AssistantApiToken, type AssistantBand, type AssistantJob, type AssistantRecord, type AssistantSession, type AssistantStep } from '../api'
import { erDraftFromSpec, groupOps, opChange, opLabel, readChangeset, readPlan, sequenceDraftFromSpec, useCaseDraftFromSpec, toggleOp, type Changeset, type PlanItem } from '../assistantChangeset'
import type { SequenceSpecDraft, SpecDraft, UseCaseSpecDraft } from '../types'
import { asFlowSpec, type FlowSpec } from '../flowSpec'
import { apiUrl } from '../apiBase'
import { fetchProviders } from '../providersApi'
import { downloadBytes, safeFileName } from '../download'
import { parseSpec, signatureOf, toJsonSpec } from '../spec'
import { parseSequenceSpec, signatureOfSequence, toSequenceJson } from '../sequenceSpec'
import { parseUseCaseSpec, signatureOfUseCase, toUseCaseJson } from '../usecaseSpec'
import { buildRenamePlan, type EditPlan } from '../assistantEdits'
import { buildAttributePlan, buildDeleteAttributePlan } from '../assistantAttribute'
import { buildUseCaseLinkPlan, buildUseCaseNodePlan } from '../assistantUseCaseLink'
import { draftFromAppliedSpec } from '../assistantApplySpec'
import { ASSIST_POS_STORAGE_KEY } from '../brandStorage'
import {
  ASSISTANT_CLIENT_HISTORY_TEXT_MAX,
  ASSISTANT_EXECUTION_RECORDS_MAX,
  ASSISTANT_MESSAGE_MAX,
  ASSISTANT_STREAM_PREVIEW_TEXT_MAX,
} from '../limits'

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

// Keep the saved position as the preferred anchor. The preview footer can
// move when a draft loads, the viewport changes or a notice disappears.
function useDownloadClearance(workbench: boolean, pos: AssistPos | null, open: boolean) {
  const fab = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const button = fab.current
    const shell = button?.parentElement
    if (!workbench || !button || !shell) return
    let shift = 0
    let frame = 0
    const update = () => {
      frame = 0
      const rect = button.getBoundingClientRect()
      // Workbench routes stay mounted under hidden parents.
      const footer = Array.from(document.querySelectorAll('.preview-foot.has-result .foot-actions'))
        .find(actions => actions.getClientRects().length > 0)?.getBoundingClientRect()
      const gap = 10
      const top = rect.top - shift
      const bottom = rect.bottom - shift
      let next = 0
      if (footer && footer.bottom > 0 && footer.top < window.innerHeight &&
          rect.right > footer.left - gap && rect.left < footer.right + gap &&
          bottom > footer.top - gap && top < footer.bottom + gap) {
        const above = footer.top - gap - bottom
        const below = footer.bottom + gap - top
        next = top + above >= 8 ? above : below
        if (bottom + next > window.innerHeight - 8) next = 0
      }
      if (shift !== next) {
        shift = next
        shell.style.translate = `0 ${shift}px`
      }
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(button)
    // The flow workbench loads lazily after the assistant has mounted.
    const observePanels = () => {
      document.querySelectorAll('main.workspace, .panel.preview').forEach(node => observer.observe(node))
      schedule()
    }
    const mountObserver = new MutationObserver(records => {
      if (records.some(record => Array.from(record.addedNodes).some(node =>
        node instanceof Element && (node.matches('.panel.preview, .preview-foot') ||
          node.querySelector('.panel.preview, .preview-foot'))))) observePanels()
    })
    mountObserver.observe(document.body, { childList: true, subtree: true })
    observePanels()
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    update()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      mountObserver.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      shell.style.removeProperty('translate')
    }
  }, [workbench, pos, open])
  return fab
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
  seq?: number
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
  const [menuOpen, setMenuOpen] = useState(false)
  const [records, setRecords] = useState<AssistantRecord[]>([])
  const [recordState, setRecordState] = useState<'loading' | 'ready' | 'error'>('ready')
  const [sessionRecords, setSessionRecords] = useState<AssistantRecord[]>([])
  const visibleRecords = token ? records : sessionRecords
  const [sessionId, setSessionId] = useState<string>()
  const [sessions, setSessions] = useState<AssistantSession[]>([])
  const [saveSessions, setSaveSessions] = useState(true)
  const [apiTokens, setApiTokens] = useState<AssistantApiToken[]>([])
  const [freshToken, setFreshToken] = useState('')
  const [tokenCopied, setTokenCopied] = useState(false)
  const sessionKey = `semantic-sand-assist-session:${variant}:${variant === 'workbench' ? workbench?.diagramKind ?? 'er' : 'welcome'}`
  const chatContext = variant === 'workbench' ? workbench?.diagramKind ?? 'er' : 'welcome'
  const restoredSession = useRef('')
  const pendingChangeset = useRef<Changeset | null>(null)
  const mcpPending = useRef(false)
  const mcpSeen = useRef('')
  const workbenchRef = useRef(workbench)
  workbenchRef.current = workbench
  const [restoreTick, setRestoreTick] = useState(0)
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
  const [thinkSupport, setThinkSupport] = useState(false)
  const [thinkOn, setThinkOn] = useState(() => {
    try { return sessionStorage.getItem('semantic-sand-assist-think') === '1' } catch { return false }
  })
  const [thinkBudget, setThinkBudget] = useState<'low' | 'medium' | 'high'>(() => {
    try {
      const raw = sessionStorage.getItem('semantic-sand-assist-think-budget')
      return raw === 'low' || raw === 'high' ? raw : 'medium'
    } catch { return 'medium' }
  })
  const [streamPreview, setStreamPreview] = useState({ answer: '', reasoning: '', status: '' })
  const [thinkElapsed, setThinkElapsed] = useState(0)
  const thinkStartedAt = useRef(0)
  const turnRequest = useRef<AbortController | null>(null)
  const activeJob = useRef<string>('')
  const [jobs, setJobs] = useState<AssistantJob[]>([])
  useEffect(() => {
    if (!token) { setJobs([]); return }
    const controller = new AbortController()
    assistantJobs(token, controller.signal).then(items => {
      if (!controller.signal.aborted) setJobs(items)
    }).catch(() => { if (!controller.signal.aborted) setJobs([]) })
    return () => controller.abort()
  }, [token, open, busy])
  useEffect(() => () => { turnRequest.current?.abort() }, [token, variant, workbench?.diagramKind])
  useEffect(() => {
    if (!token) { setThinkSupport(false); return }
    let cancelled = false
    fetchProviders(token).then((payload) => {
      if (cancelled) return
      const mainId = payload.roles?.main || payload.active_id
      const channel = payload.providers.find((item) => item.id === mainId)
      setThinkSupport(Boolean(channel?.capabilities?.supports_thinking))
    }).catch(() => { if (!cancelled) setThinkSupport(false) })
    return () => { cancelled = true }
  }, [token, open])
  useEffect(() => {
    if (!token || variant !== 'workbench') return
    const controller = new AbortController()
    const pull = () => {
      assistantDraftPending(token, controller.signal).then((change) => {
        if (controller.signal.aborted || !change) return
        const pending = readChangeset(change as { type: string; diagram_kind?: string; spec?: unknown; ops?: unknown; plan?: unknown })
        if (!pending) return
        const stamp = JSON.stringify(change)
        if (stamp === mcpSeen.current) return
        mcpSeen.current = stamp
        mcpPending.current = true
        pendingChangeset.current = pending
        applyPendingChangeset()
        onOpenChange(true)
        setView('chat')
        push('bot', a.mcpPending, 'product_tool')
      }).catch(() => undefined)
    }
    pull()
    const timer = window.setInterval(pull, 2500)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [token, variant, workbench?.diagramKind, a.mcpPending, onOpenChange])
  useEffect(() => {
    if (!token || view !== 'records') return
    const controller = new AbortController()
    assistantTokens(token, controller.signal).then(items => {
      if (!controller.signal.aborted) setApiTokens(items)
    }).catch(() => undefined)
    return () => controller.abort()
  }, [token, view])
  const [proposal, setProposal] = useState<Proposal>()
  const [choices, setChoices] = useState<Proposal[]>([])
  const [renameChoices, setEditChoices] = useState<EditPlan[]>([])
  const [renamePlan, setEditPlan] = useState<EditPlan>()
  const [renameUndo, setRenameUndo] = useState<EditPlan>()
  const [cardinalityUndo, setCardinalityUndo] = useState<Proposal>()
  const [changeset, setChangeset] = useState<{ kind: 'flow' | 'er' | 'usecase' | 'sequence'; source: FlowSpec | SpecDraft | UseCaseSpecDraft | SequenceSpecDraft; data: Changeset; selected: Set<string> }>()
  const [changesetChoices, setChangesetChoices] = useState<Changeset[]>([])
  const [planItems, setPlanItems] = useState<PlanItem[]>([])
  const [flowUndo, setFlowUndo] = useState<
    | { kind: 'flow'; before: FlowSpec; after: FlowSpec }
    | { kind: 'er'; before: SpecDraft; after: SpecDraft }
    | { kind: 'usecase'; before: UseCaseSpecDraft; after: UseCaseSpecDraft }
    | { kind: 'sequence'; before: SequenceSpecDraft; after: SequenceSpecDraft }
  >()
  const lastDiagramKind = useRef(workbench?.diagramKind)
  useEffect(() => {
    const kind = workbench?.diagramKind
    const previous = lastDiagramKind.current
    lastDiagramKind.current = kind
    if (!previous || !kind || previous === kind) return
    setProposal(undefined)
    setChoices([])
    setEditChoices([])
    setEditPlan(undefined)
    setRenameUndo(undefined)
    setCardinalityUndo(undefined)
    setChangeset(undefined)
    setChangesetChoices([])
    setPlanItems([])
    setFlowUndo(undefined)
    pendingChangeset.current = null
  }, [variant, workbench?.diagramKind])
  const [messages, setMessages] = useState<Message[]>(() => [
    { id: nextId(), role: 'bot', text: a.greeting },
  ])
  const draftSource = () => {
    const current = workbenchRef.current
    const kind = variant === 'workbench' ? current?.diagramKind ?? 'er' : 'er'
    const source = kind === 'flow' ? current?.flowSpec
      : kind === 'usecase' ? current?.useCaseSpec
        : kind === 'sequence' ? current?.sequenceSpec
          : current?.spec
    return { kind, source }
  }
  const draftSignature = (kind: 'flow' | 'er' | 'usecase' | 'sequence', draft: FlowSpec | SpecDraft | UseCaseSpecDraft | SequenceSpecDraft) => (
    kind === 'flow' ? JSON.stringify(draft)
      : kind === 'usecase' ? signatureOfUseCase(draft as UseCaseSpecDraft)
        : kind === 'sequence' ? signatureOfSequence(draft as SequenceSpecDraft)
          : signatureOf(draft as SpecDraft)
  )
  const specSignature = (kind: 'flow' | 'er' | 'usecase' | 'sequence', spec: unknown) => {
    if (kind === 'flow') {
      const flow = asFlowSpec(spec)
      return flow ? JSON.stringify(flow) : null
    }
    if (kind === 'usecase') {
      const parsed = parseUseCaseSpec(spec)
      return parsed.ok ? signatureOfUseCase(parsed.spec) : null
    }
    if (kind === 'sequence') {
      const parsed = parseSequenceSpec(spec)
      return parsed.ok ? signatureOfSequence(parsed.spec) : null
    }
    const parsed = parseSpec(spec)
    return parsed.ok ? signatureOf(parsed.spec) : null
  }
  const sameDraft = (
    kind: 'flow' | 'er' | 'usecase' | 'sequence',
    live: FlowSpec | SpecDraft | UseCaseSpecDraft | SequenceSpecDraft | undefined,
    source: FlowSpec | SpecDraft | UseCaseSpecDraft | SequenceSpecDraft,
  ) => Boolean(live && (live === source || draftSignature(kind, live) === draftSignature(kind, source)))
  const draftEmpty = (kind: 'flow' | 'er' | 'usecase' | 'sequence', draft: FlowSpec | SpecDraft | UseCaseSpecDraft | SequenceSpecDraft) => (
    kind === 'flow' ? !(draft as FlowSpec).nodes.length
      : kind === 'usecase' ? !(draft as UseCaseSpecDraft).actors.length && !(draft as UseCaseSpecDraft).useCases.length
        : kind === 'sequence' ? !(draft as SequenceSpecDraft).participants.length
          : !(draft as SpecDraft).entities.length
  )
  const proposalEmpty = (pending: Changeset) => {
    const signature = specSignature(pending.kind, pending.spec)
    if (!signature) return false
    if (pending.kind === 'flow') return !(asFlowSpec(pending.spec)?.nodes.length)
    if (pending.kind === 'usecase') {
      const parsed = parseUseCaseSpec(pending.spec)
      return parsed.ok && !parsed.spec.actors.length && !parsed.spec.useCases.length
    }
    if (pending.kind === 'sequence') {
      const parsed = parseSequenceSpec(pending.spec)
      return parsed.ok && !parsed.spec.participants.length
    }
    const parsed = parseSpec(pending.spec)
    return parsed.ok && !parsed.spec.entities.length
  }
  const applyPendingChangeset = () => {
    const pending = pendingChangeset.current
    if (!pending) return
    const { kind, source } = draftSource()
    if (!source || pending.kind !== kind) return
    if (workbenchRef.current?.draftHydrated === false) return
    if (draftEmpty(kind, source) && !proposalEmpty(pending)) return
    setChangeset({
      kind: pending.kind,
      source: source as FlowSpec | SpecDraft | UseCaseSpecDraft | SequenceSpecDraft,
      data: pending,
      selected: new Set(pending.ops.map(op => op.id)),
    })
    pendingChangeset.current = null
  }
  const applySessionView = (view: { messages: Array<{ role: 'user' | 'bot'; text: string; band?: string; seq: number }>; changeset?: Record<string, unknown> | null; plan?: unknown }, id: string) => {
    setSessionId(id)
    try { sessionStorage.setItem(sessionKey, id) } catch { /* ignore quota */ }
    const restored = view.messages.filter(item => item.text).map(item => ({
      id: nextId(),
      context: chatContext,
      role: item.role,
      text: item.text,
      band: item.band as AssistantBand | undefined,
      seq: item.seq,
    }))
    setMessages(restored.length ? restored : [{ id: nextId(), role: 'bot', text: a.greeting }])
    const pending = view.changeset && typeof view.changeset === 'object' ? readChangeset(view.changeset as { type: string; diagram_kind?: string; spec?: unknown; ops?: unknown; plan?: unknown }) : null
    pendingChangeset.current = pending
    if (pending) applyPendingChangeset()
    else setChangeset(undefined)
    setPlanItems(readPlan(view.plan) ?? [])
    setRestoreTick(tick => tick + 1)
  }
  useEffect(() => {
    applyPendingChangeset()
    setChangeset((current) => {
      if (!current) return current
      const { kind, source } = draftSource()
      if (!source || current.kind !== kind || current.source === source) return current
      const live = source as FlowSpec | SpecDraft | UseCaseSpecDraft | SequenceSpecDraft
      const proposalSig = specSignature(current.kind, current.data.spec)
      return draftEmpty(current.kind, current.source) || sameDraft(current.kind, live, current.source)
        || Boolean(proposalSig && proposalSig === draftSignature(current.kind, live))
        ? { ...current, source: live }
        : current
    })
  }, [variant, workbench?.diagramKind, workbench?.draftHydrated, workbench?.spec, workbench?.useCaseSpec, workbench?.sequenceSpec, workbench?.flowSpec, restoreTick])
  useEffect(() => {
    if (!token) {
      setSessionId(undefined)
      setSessions([])
      restoredSession.current = ''
      pendingChangeset.current = null
      return
    }
    const restoreKey = `${token}:${sessionKey}`
    if (restoredSession.current === restoreKey) return
    const controller = new AbortController()
    assistantSessions(token, controller.signal).then(async (result) => {
      if (controller.signal.aborted) return
      setSessions(result.sessions)
      setSaveSessions(result.save)
      if (!result.save) {
        restoredSession.current = restoreKey
        return
      }
      let stored = ''
      try { stored = sessionStorage.getItem(sessionKey) ?? '' } catch { stored = '' }
      const match = result.sessions.find(item => item.id === stored)
        ?? result.sessions.find(item => item.surface === variant && item.kind === (variant === 'workbench' ? workbench?.diagramKind ?? 'er' : 'er'))
      if (!match) {
        restoredSession.current = restoreKey
        return
      }
      const loaded = await assistantSession(token, match.id, controller.signal)
      if (controller.signal.aborted) return
      applySessionView(loaded.view, loaded.session.id)
      restoredSession.current = restoreKey
    }).catch(() => undefined)
    return () => controller.abort()
  }, [token, variant, workbench?.diagramKind, sessionKey])
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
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
  const fabRef = useDownloadClearance(variant === 'workbench', pos, open)

  useEffect(() => {
    const onResize = () => setPos((current) => (current ? clampAssistPos(current.right, current.bottom) : current))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const shellStyle: CSSProperties | undefined = pos
    ? { right: pos.right, bottom: pos.bottom }
    : undefined

  const onDragPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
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

  const onDragPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && dx * dx + dy * dy < 25) return
    drag.moved = true
    const next = clampAssistPos(drag.originRight - dx, drag.originBottom - dy)
    setPos(next)
  }

  const finishDragPointer = (event: ReactPointerEvent<HTMLElement>, toggleOnClick: boolean) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (!drag.moved) {
      if (toggleOnClick) onOpenChange(!open)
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
  }, [open, view, messages, busy, proposal, choices, renamePlan, renameChoices, renameUndo, cardinalityUndo, changeset, changesetChoices])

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
        text: item.text.slice(0, ASSISTANT_CLIENT_HISTORY_TEXT_MAX),
        band: item.band,
        topic: item.topic,
      }))

  const traceBits = (trace?: Record<string, unknown>) => {
    if (!trace) return []
    const bits: string[] = []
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
    setChangesetChoices([])
    setPlanItems([])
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
          if (event.type === 'job' && event.id) activeJob.current = event.id
          const text = typeof event.text === 'string' ? event.text : ''
          if (event.type === 'reasoning') {
            if (!thinkStartedAt.current) thinkStartedAt.current = Date.now()
            reasoning = (reasoning + text).slice(0, ASSISTANT_STREAM_PREVIEW_TEXT_MAX)
            setStreamPreview(p => ({ ...p, reasoning }))
            return
          }
          if (event.type === 'answer') {
            if (thinkStartedAt.current && !thinkEndedAt) thinkEndedAt = Date.now()
            setStreamPreview(p => ({ ...p, answer: (p.answer + text).slice(0, ASSISTANT_STREAM_PREVIEW_TEXT_MAX) }))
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
        session_id: sessionId,
        thinking: thinkSupport && thinkOn,
        thinking_budget: thinkBudget,
      })
      if (request.signal.aborted) return true
      if (turn.session_id) {
        setSessionId(turn.session_id)
        try { sessionStorage.setItem(sessionKey, turn.session_id) } catch { /* ignore quota */ }
      }

      if (turn.actions.some((item) => item.type === 'open_review')) {
        if (turn.messages.length === 1 && !turn.trace?.chat_loop) setView('review')
        if (workbench?.spec?.entities.length) setCheckRequest((previous) => previous + 1)
      }

      const steps = turn.trace?.steps
      if (Array.isArray(steps)) {
        const now = Date.now()
        setSessionRecords(items => [{ id: now, created: new Date(now).toISOString(), steps: steps as AssistantStep[] }, ...items].slice(0, ASSISTANT_EXECUTION_RECORDS_MAX))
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
      const planned = turn.actions.map(item => item.type === 'plan' ? readPlan((item as { items?: unknown }).items) : null).find(item => item !== null)
      if (planned) setPlanItems(planned)
      const proposed = changeSource ? turn.actions.map(readChangeset).find(item => item !== null) : undefined
      const changeKind = flowSource ? 'flow' : useCaseSource ? 'usecase' : sequenceSource ? 'sequence' : 'er'
      if (changeSource && proposed && proposed.kind === changeKind) {
        setChangeset({ kind: proposed.kind, source: changeSource, data: proposed, selected: new Set(proposed.ops.map(op => op.id)) })
      }
      const optionAction = turn.actions.find(item => item.type === 'edit_choices')
      if (changeSource && optionAction && Array.isArray(optionAction.choices)) {
        const options = optionAction.choices.flatMap(item => {
          if (!('type' in item)) return []
          const parsed = readChangeset(item)
          return parsed && parsed.kind === changeKind ? [parsed] : []
        })
        if (options.length === 1) {
          setChangeset({ kind: options[0].kind, source: changeSource, data: options[0], selected: new Set(options[0].ops.map(op => op.id)) })
        } else if (options.length > 1) {
          setChangesetChoices(options)
        }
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
          (item.choices ?? []).flatMap(choice => {
            if (!('target' in choice)) return []
            return (item.type === 'usecase_node' ? buildUseCaseNodePlan(renameSource, choice)
              : item.type === 'usecase_link' ? buildUseCaseLinkPlan(renameSource, choice)
              : item.type === 'delete_attribute' ? buildDeleteAttributePlan(renameSource, choice)
              : item.type === 'add_attribute' ? buildAttributePlan(renameSource, choice) : buildRenamePlan(renameSource, choice, editKind)) ?? []
          }))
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
      if (token && turn.session_id) {
        try {
          const loaded = await assistantSession(token, turn.session_id)
          const restored = loaded.view.messages.filter(item => item.text).map(item => ({
            id: nextId(),
            context: chatContext,
            role: item.role,
            text: item.text,
            band: item.band as AssistantBand | undefined,
            seq: item.seq,
          }))
          if (restored.length) setMessages(restored)
          const listed = await assistantSessions(token)
          setSessions(listed.sessions)
        } catch { /* keep the local transcript if the log cannot be reloaded */ }
      }
    } catch (error) {
      if (request.signal.aborted || (error instanceof ApiError && error.kind === 'cancelled')) return true
      push('bot', error instanceof ApiError ? error.message : a.turnFailed, 'refuse')
    } finally {
      if (turnRequest.current === request) turnRequest.current = null
      activeJob.current = ''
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
      if (applied) {
        setProposal(undefined)
        setCardinalityUndo({ ...proposal, source: proposal.draft, draft: proposal.source })
      }
    } finally {
      setBusy(false)
    }
  }

  const undoCardinality = async () => {
    if (!cardinalityUndo || !workbench?.applyCardinality || busy) return
    if (variant !== 'workbench' || workbench.spec !== cardinalityUndo.source) {
      setCardinalityUndo(undefined)
      push('bot', a.editStale)
      return
    }
    setBusy(true)
    try {
      const applied = await workbench.applyCardinality(cardinalityUndo.source, cardinalityUndo.draft)
      if (applied) setCardinalityUndo(undefined)
      push('bot', applied ? a.editUndone : a.cardinalityFailed, 'product_tool')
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
    const board = workbenchRef.current
    const live = kind === 'flow' ? board?.flowSpec : kind === 'usecase' ? board?.useCaseSpec
      : kind === 'sequence' ? board?.sequenceSpec : board?.spec
    const proposalSig = specSignature(kind, data.spec)
    const liveMatchesProposal = Boolean(live && proposalSig && proposalSig === draftSignature(kind, live))
    if (variant !== 'workbench' || !live || (!sameDraft(kind, live, source) && !liveMatchesProposal)) {
      setChangeset(undefined)
      push('bot', a.editStale)
      return
    }
    const bound = live
    setBusy(true)
    try {
      const payload = kind === 'flow' ? bound : kind === 'usecase' ? toUseCaseJson(bound as UseCaseSpecDraft)
        : kind === 'sequence' ? toSequenceJson(bound as SequenceSpecDraft) : toJsonSpec(bound as SpecDraft)
      const raw = chosen.length === data.ops.length ? data.spec
        : await applyAssistantChangeset(token, kind, payload, chosen.map(({ op, args }) => ({ op, args })))
      const liveAfter = () => {
        const current = workbenchRef.current
        return kind === 'flow' ? current?.flowSpec : kind === 'usecase' ? current?.useCaseSpec
          : kind === 'sequence' ? current?.sequenceSpec : current?.spec
      }
      const failApply = () => {
        push('bot', sameDraft(kind, liveAfter(), bound) ? a.editNotApplied : a.editStale)
      }
      if (kind === 'flow') {
        const next = asFlowSpec(raw)
        if (!next || !board?.applyFlow) throw new ApiError(a.editNotApplied, 'shape')
        if (!board.applyFlow(bound as FlowSpec, next)) {
          failApply()
          return
        }
        setFlowUndo({ kind: 'flow', before: bound as FlowSpec, after: next })
      } else if (kind === 'usecase') {
        const next = useCaseDraftFromSpec(bound as UseCaseSpecDraft, raw)
        if (!next || !board?.applyRename) throw new ApiError(a.editNotApplied, 'shape')
        if (!await board.applyRename(bound as UseCaseSpecDraft, next, 'usecase')) {
          failApply()
          return
        }
        setFlowUndo({ kind: 'usecase', before: bound as UseCaseSpecDraft, after: next })
      } else if (kind === 'sequence') {
        const next = sequenceDraftFromSpec(bound as SequenceSpecDraft, raw)
        if (!next || !board?.applyRename) throw new ApiError(a.editNotApplied, 'shape')
        if (!await board.applyRename(bound as SequenceSpecDraft, next, 'sequence')) {
          failApply()
          return
        }
        setFlowUndo({ kind: 'sequence', before: bound as SequenceSpecDraft, after: next })
      } else {
        const next = erDraftFromSpec(bound as SpecDraft, raw)
        if (!next || !board?.applyRename) throw new ApiError(a.editNotApplied, 'shape')
        if (!await board.applyRename(bound as SpecDraft, next, 'er')) {
          failApply()
          return
        }
        setFlowUndo({ kind: 'er', before: bound as SpecDraft, after: next })
      }
      setChangeset(undefined)
      if (token && sessionId) void assistantSessionMark(token, sessionId, 'applied').catch(() => undefined)
      if (token && mcpPending.current) {
        mcpPending.current = false
        mcpSeen.current = ''
        void assistantDraftPendingClear(token).catch(() => undefined)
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
      if (ok && token && sessionId) void assistantSessionMark(token, sessionId, 'undo').catch(() => undefined)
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
    if (!band || band === 'model') return null
    return a.bandLabel[band]
  }

  const startNewChat = () => {
    setSessionId(undefined)
    try { sessionStorage.removeItem(sessionKey) } catch { /* ignore */ }
    setMessages([{ id: nextId(), role: 'bot', text: a.greeting }])
    pendingChangeset.current = null
    setChangeset(undefined)
    setPlanItems([])
    setView('chat')
    setMenuOpen(false)
  }

  const chatIdle = !busy && messages.length === 1 && messages[0]?.role === 'bot' && messages[0].text === a.greeting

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
        <section
          className={'ai-assist-panel' + (view === 'chat' && chatIdle ? ' is-idle' : '')}
          id={panelId}
          aria-label={a.panelAria}
        >
          <header
            className="ai-assist-head"
            onPointerDown={(event) => {
              if ((event.target as HTMLElement).closest('button')) return
              onDragPointerDown(event)
            }}
            onPointerMove={onDragPointerMove}
            onPointerUp={(event) => finishDragPointer(event, false)}
            onPointerCancel={(event) => finishDragPointer(event, false)}
          >
            <button
              type="button"
              className="ai-assist-icon-btn"
              aria-label={a.menuAria}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((value) => !value)}
            >
              <span className="ai-assist-menu-icon" aria-hidden="true" />
            </button>
            <strong className="ai-assist-head-title" hidden={view === 'chat' && chatIdle}>{a.brand}</strong>
            <div className="ai-assist-head-actions">
              <button
                type="button"
                className="ai-assist-icon-btn"
                aria-label={a.sessionNew}
                title={a.sessionNew}
                disabled={busy}
                onClick={startNewChat}
              >
                <span className="ai-assist-plus-icon" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ai-assist-close"
                aria-label={a.closeAria}
                onClick={() => { setMenuOpen(false); onOpenChange(false) }}
              >
                ×
              </button>
            </div>
          </header>

          {menuOpen ? (
            <div className="ai-assist-drawer" role="dialog" aria-label={a.tabsAria}>
              <button type="button" className="ai-assist-drawer-backdrop" aria-label={a.menuClose} onClick={() => setMenuOpen(false)} />
              <div className="ai-assist-drawer-panel">
                <button type="button" className="ai-assist-drawer-new" disabled={busy} onClick={startNewChat}>
                  {a.sessionNew}
                </button>
                <nav className="ai-assist-drawer-nav" aria-label={a.tabsAria}>
                  {([
                    ['chat', a.tabChat],
                    ['review', a.tabReview],
                    ['records', a.tabRecords],
                    ['skills', a.tabSkills],
                  ] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={'ai-assist-drawer-link' + (view === id ? ' is-on' : '')}
                      onClick={() => { setView(id); setMenuOpen(false) }}
                    >
                      {label}
                    </button>
                  ))}
                </nav>
                {token ? (
                  <div className="ai-assist-drawer-sessions">
                    <p>{a.sessionList}</p>
                    {sessions.length === 0 ? (
                      <span className="ai-assist-drawer-empty">{a.sessionNew}</span>
                    ) : sessions.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={'ai-assist-drawer-session' + (item.id === sessionId ? ' is-on' : '')}
                        disabled={busy}
                        title={item.title}
                        onClick={() => {
                          void assistantSession(token, item.id).then((loaded) => {
                            applySessionView(loaded.view, loaded.session.id)
                            setView('chat')
                            setMenuOpen(false)
                          }).catch(() => undefined)
                        }}
                      >
                        {item.title}
                      </button>
                    ))}
                    {sessionId ? (
                      <button
                        type="button"
                        className="ai-assist-drawer-link"
                        disabled={busy}
                        onClick={() => {
                          void assistantSessionDelete(token, sessionId).then(() => {
                            setSessions((items) => items.filter((item) => item.id !== sessionId))
                            startNewChat()
                          }).catch(() => undefined)
                        }}
                      >
                        {a.sessionDelete}
                      </button>
                    ) : null}
                  </div>
                ) : null}
                <div className="ai-assist-drawer-foot">
                  {variant === 'welcome' ? (
                    <>
                      <button type="button" className="ai-assist-link is-accent" onClick={() => { setMenuOpen(false); onStart() }}>{a.startDrawing}</button>
                      <button type="button" className="ai-assist-link" onClick={() => { setMenuOpen(false); onSample() }}>{a.trySample}</button>
                      <button type="button" className="ai-assist-link" onClick={() => { setMenuOpen(false); onOpen() }}>{a.workbench}</button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="ai-assist-link is-accent" onClick={() => { setMenuOpen(false); onStart() }}>{a.goDescribe}</button>
                      <button type="button" className="ai-assist-link" onClick={() => { setMenuOpen(false); onSample() }}>{a.loadSample}</button>
                      <button type="button" className="ai-assist-link" onClick={() => { setMenuOpen(false); onOpen() }}>{a.backHome}</button>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {view !== 'chat' ? (
            <div className="ai-assist-subhead">
              <button type="button" className="ai-assist-link" onClick={() => setView('chat')}>{a.backToChat}</button>
              <strong>{view === 'review' ? a.tabReview : view === 'records' ? a.tabRecords : a.tabSkills}</strong>
            </div>
          ) : null}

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
                {token ? (
                  <label className="ai-assist-session-save">
                    <input
                      type="checkbox"
                      checked={saveSessions}
                      onChange={(event) => {
                        const on = event.target.checked
                        setSaveSessions(on)
                        void assistantSessionSave(token, on).catch(() => setSaveSessions(!on))
                      }}
                    />
                    {a.sessionSave}
                  </label>
                ) : null}
                {visibleRecords.length > 0 && recordState === 'ready' ? (
                  <span className="ai-assist-records-count">{a.recordsCount(visibleRecords.length)}</span>
                ) : null}
              </div>
              {token ? (
                <div className="ai-assist-mcp">
                  <p className="ai-assist-records-hint">{a.mcpHint}</p>
                  <button
                    type="button"
                    className="ai-skills-btn"
                    onClick={() => {
                      setTokenCopied(false)
                      void assistantTokenCreate(token).then((created) => {
                        setFreshToken(created.token)
                        return assistantTokens(token)
                      }).then(setApiTokens).catch(() => undefined)
                    }}
                  >
                    {a.mcpCreate}
                  </button>
                  {freshToken ? (
                    <div className="ai-assist-mcp-fresh">
                      <p className="ai-assist-records-hint">{a.mcpOnce}</p>
                      <code className="ai-assist-mcp-token">{freshToken}</code>
                      <button
                        type="button"
                        className="ai-skills-btn"
                        onClick={() => {
                          void navigator.clipboard.writeText(freshToken).then(() => {
                            setTokenCopied(true)
                            window.setTimeout(() => setTokenCopied(false), 2000)
                          }).catch(() => undefined)
                        }}
                      >
                        {tokenCopied ? a.mcpCopied : a.mcpCopy}
                      </button>
                    </div>
                  ) : null}
                  {apiTokens.map((item) => (
                    <div key={item.id} className="ai-assist-mcp-row">
                      <span>{item.prefix}…</span>
                      <button type="button" className="ai-assist-link" onClick={() => {
                        void assistantTokenRevoke(token, item.id).then(() => assistantTokens(token)).then(setApiTokens).catch(() => undefined)
                      }}>{a.mcpRevoke}</button>
                    </div>
                  ))}
                </div>
              ) : null}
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
                                    {step.args ? <span className="ai-assist-record-step-args">{step.args}</span> : null}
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
            {token && jobs.some(item => item.status === 'interrupted' || item.status === 'running') ? (
              <div className="ai-assist-sessions">
                <span>{jobs.some(item => item.status === 'running') ? a.jobRunning : a.jobInterrupted}</span>
                {jobs.filter(item => item.status === 'interrupted' || item.status === 'running').map(item => (
                  <button key={item.id} type="button" className="ai-skills-btn" disabled={busy} onClick={() => {
                    if (!token || busy) return
                    const request = new AbortController()
                    turnRequest.current = request
                    activeJob.current = item.id
                    setBusy(true)
                    const started = item.status === 'interrupted'
                      ? assistantJobResume(token, item.id).then(job => (typeof job.id === 'string' && job.id ? job.id : item.id))
                      : Promise.resolve(item.id)
                    void started.then(jobId => {
                      activeJob.current = jobId
                      return assistantJobStream(token, jobId, {
                        signal: request.signal,
                        onEvent: event => {
                          const text = typeof event.text === 'string' ? event.text : ''
                          if (text) setStreamPreview(p => ({ ...p, status: text }))
                        },
                      })
                    }).then(async (turn) => {
                      if (turn.session_id) {
                        const loaded = await assistantSession(token, turn.session_id)
                        applySessionView(loaded.view, loaded.session.id)
                      }
                      setJobs(await assistantJobs(token))
                    }).catch((error) => {
                      if (!request.signal.aborted) push('bot', error instanceof ApiError ? error.message : a.turnFailed, 'refuse')
                    }).finally(() => {
                      if (turnRequest.current === request) turnRequest.current = null
                      activeJob.current = ''
                      setBusy(false)
                      setStreamPreview({ answer: '', reasoning: '', status: '' })
                    })
                  }}>{item.status === 'interrupted' ? a.jobResume : a.jobWatch}</button>
                ))}
              </div>
            ) : null}
            <div className={'ai-assist-messages' + (chatIdle ? ' is-empty' : '')} ref={listRef}>
              {chatIdle ? (
                <div className="ai-assist-empty">
                  <div className="ai-assist-empty-hero">
                    <BrandMark size={28} className="ai-assist-brand" />
                    <strong>{variant === 'welcome' ? a.emptyTitleWelcome : a.emptyTitle}</strong>
                  </div>
                  {variant === 'workbench' ? <p>{a.emptyHint}</p> : null}
                </div>
              ) : null}
              {messages.filter((message, index) => !(index === 0 && message.role === 'bot' && message.text === a.greeting)).map((message) => (
                <div key={message.id} className={'ai-assist-bubble is-' + message.role}>
                  {message.role === 'bot' && message.band && message.band !== 'model' && (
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
                  {token && sessionId && message.seq ? (
                    <button
                      type="button"
                      className="ai-assist-link"
                      disabled={busy}
                      onClick={() => {
                        void assistantSessionFork(token, sessionId, message.seq!).then(loaded => {
                          setSessions(items => [loaded.session, ...items.filter(item => item.id !== loaded.session.id)])
                          applySessionView(loaded.view, loaded.session.id)
                        }).catch(() => undefined)
                      }}
                    >
                      {a.sessionFork}
                    </button>
                  ) : null}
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
                  {(message.trace?.tool === 'draft.open_review' || (Array.isArray(message.trace?.tools) && message.trace.tools.includes('draft.open_review'))) && !message.trace.blocked ? (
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
              {cardinalityUndo ? (
                <div className="ai-assist-proposal is-undo">
                  <div className="ai-skills-actions">
                    <button
                      type="button"
                      className="ai-skills-btn"
                      disabled={busy || !token}
                      onClick={() => void undoCardinality()}
                    >
                      {a.editUndoCardinality}
                    </button>
                  </div>
                </div>
              ) : null}
              {planItems.length > 0 && !changeset ? (
                <details className="ai-assist-proposal ai-assist-plan">
                  <summary>{a.planTitle}</summary>
                  <ul className="ai-assist-changeset">
                    {planItems.map(item => (
                      <li key={item.id} className={'is-' + item.status}>{item.text}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {changesetChoices.length > 0 ? (
                <div className="ai-assist-proposal">
                  <div className="ai-assist-proposal-head">
                    <strong>{a.editChooseTarget}</strong>
                  </div>
                  <div className="ai-assist-proposal-choices">
                    {changesetChoices.map((option, index) => (
                      <button
                        type="button"
                        className="ai-skills-btn"
                        key={option.ops.map(op => op.id + op.zh).join('|') || String(index)}
                        disabled={busy}
                        onClick={() => {
                          const source = option.kind === 'flow' ? workbench?.flowSpec
                            : option.kind === 'usecase' ? workbench?.useCaseSpec
                              : option.kind === 'sequence' ? workbench?.sequenceSpec
                                : workbench?.spec
                          if (!source) return
                          setChangeset({
                            kind: option.kind,
                            source,
                            data: option,
                            selected: new Set(option.ops.map(op => op.id)),
                          })
                          setChangesetChoices([])
                        }}
                      >
                        {option.ops.map(op => opLabel(op, locale)).join('；')}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              {changeset ? (
                <div className="ai-assist-proposal">
                  <div className="ai-assist-proposal-head">
                    <strong>{a.flowChangesetTitle}</strong>
                  </div>
                  {(changeset.data.plan ?? planItems).length > 0 ? (
                    <details className="ai-assist-plan" open>
                      <summary>{a.planTitle}</summary>
                      <ul className="ai-assist-changeset">
                        {(changeset.data.plan ?? planItems).map(item => (
                          <li key={item.id} className={'is-' + item.status}>{item.text}</li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                  <div className="ai-assist-changeset-groups">
                    {groupOps(changeset.data.ops, changeset.data.kind, changeset.data.spec, locale).map((group) => (
                      <section key={group.key} className="ai-assist-changeset-group">
                        <strong>{group.title}</strong>
                        <ul className="ai-assist-changeset">
                          {group.ops.map((op) => (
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
                                <span className={'ai-assist-changeset-kind is-' + opChange(op.op)}>
                                  {opChange(op.op) === 'add' ? a.flowChangesetAdd : opChange(op.op) === 'delete' ? a.flowChangesetDelete : a.flowChangesetEdit}
                                </span>
                                <span>{opLabel(op, locale)}</span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      </section>
                    ))}
                  </div>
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
                      {changeset.selected.size === changeset.data.ops.length
                        ? a.flowChangesetConfirmAll
                        : a.flowChangesetApply(changeset.selected.size)}
                    </button>
                    <button
                      type="button"
                      className="ai-skills-btn"
                      disabled={busy}
                      onClick={() => {
                        setChangeset(undefined)
                        if (token && sessionId) void assistantSessionMark(token, sessionId, 'changeset_rejected').catch(() => undefined)
                        if (token && mcpPending.current) {
                          mcpPending.current = false
                          mcpSeen.current = ''
                          void assistantDraftPendingClear(token).catch(() => undefined)
                        }
                      }}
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
                <p>{streamPreview.answer ? a.streamPreviewPending : streamPreview.status || a.typing}</p>
                {streamPreview.answer && <div className="ai-assist-text">{streamPreview.answer}</div>}
              </div>}
            </div>

            <div className="ai-assist-composer">
              <form className="ai-assist-dock" onSubmit={onSubmit}>
                <textarea
                  ref={inputRef}
                  className="ai-assist-dock-input"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault()
                      event.currentTarget.form?.requestSubmit()
                    }
                  }}
                  placeholder={a.placeholder}
                  aria-label={a.askAria}
                  maxLength={ASSISTANT_MESSAGE_MAX}
                  disabled={busy}
                  rows={1}
                />
                <div className="ai-assist-dock-bar">
                  {thinkSupport ? (
                    <button
                      type="button"
                      className={'ai-assist-mode' + (thinkOn ? ' is-on' : '')}
                      aria-pressed={thinkOn}
                      aria-label={a.deepThinkAria}
                      disabled={busy}
                      onClick={() => {
                        const next = !thinkOn
                        setThinkOn(next)
                        try { sessionStorage.setItem('semantic-sand-assist-think', next ? '1' : '0') } catch { /* ignore */ }
                      }}
                    >
                      {a.deepThink}
                    </button>
                  ) : null}
                  {thinkSupport && thinkOn ? (
                    <select
                      className="ai-assist-budget"
                      aria-label={a.thinkBudget}
                      value={thinkBudget}
                      disabled={busy}
                      onChange={(event) => {
                        const next = event.target.value === 'low' || event.target.value === 'high' ? event.target.value : 'medium'
                        setThinkBudget(next)
                        try { sessionStorage.setItem('semantic-sand-assist-think-budget', next) } catch { /* ignore */ }
                      }}
                    >
                      <option value="low">{a.thinkLow}</option>
                      <option value="medium">{a.thinkMedium}</option>
                      <option value="high">{a.thinkHigh}</option>
                    </select>
                  ) : null}
                  {busy && turnRequest.current ? (
                    <button
                      type="button"
                      className="ai-assist-send is-stop"
                      aria-label={a.stop}
                      onClick={() => {
                        const jobId = activeJob.current
                        if (token && jobId) void assistantJobStop(token, jobId).catch(() => undefined)
                        turnRequest.current?.abort()
                      }}
                    >
                      <span className="ai-assist-stop-icon" aria-hidden="true" />
                    </button>
                  ) : (
                    <button type="submit" className="ai-assist-send" disabled={busy || !draft.trim()} aria-label={a.send}>
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M8 12.4V3.6M8 3.6 4.4 7.2M8 3.6l3.6 3.6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                  )}
                </div>
              </form>
              {chatIdle ? (
                <div className="ai-assist-quick is-idle" aria-label={a.quickAria}>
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
          </div>
        </section>
      </div>

      {variant === 'welcome' ? <DiscoverySurvey assistantOpen={open} token={token} /> : null}

      <button
        type="button"
        className="ai-assist-fab"
        ref={fabRef}
        hidden={open}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={a.openAria}
        title={a.dragHint}
        onPointerDown={onDragPointerDown}
        onPointerMove={onDragPointerMove}
        onPointerUp={(event) => finishDragPointer(event, true)}
        onPointerCancel={(event) => finishDragPointer(event, true)}
        data-testid="ai-assistant"
      >
        <span className="ai-assist-fab-glow" aria-hidden="true" />
        <BrandMark size={28} className="ai-assist-fab-brand" />
        <span className="ai-assist-fab-label">{a.brand}</span>
      </button>
    </div>
  )
}
