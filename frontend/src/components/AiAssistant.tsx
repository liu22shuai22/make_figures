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
import ModelAssistant, { type AssistantDraft } from './ModelAssistant'
import { useLocale } from '../LocaleContext'
import { buildCardinalityProposal } from '../assistantCardinality'
import { ApiError, assistantRecords, assistantTurn, type AssistantBand, type AssistantRecord, type AssistantStep } from '../api'
import { toJsonSpec } from '../spec'
import { toUseCaseJson } from '../usecaseSpec'
import { buildRenamePlan, type EditPlan } from '../assistantEdits'
import { buildAttributePlan, buildDeleteAttributePlan } from '../assistantAttribute'
import { buildUseCaseLinkPlan, buildUseCaseNodePlan } from '../assistantUseCaseLink'

const ASSIST_POS_KEY = 'erflow-ai-assist-pos'

type AssistPos = { right: number; bottom: number }

function readAssistPos(): AssistPos | null {
  try {
    const raw = sessionStorage.getItem(ASSIST_POS_KEY)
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
}

type Role = 'bot' | 'user'
type Proposal = NonNullable<ReturnType<typeof buildCardinalityProposal>>

interface Message {
  id: string
  role: Role
  text: string
  band?: AssistantBand
  topic?: string
  trace?: Record<string, unknown>
}

let messageSeq = 0
function nextId() {
  messageSeq += 1
  return `m-${messageSeq}`
}

type RecordTone = 'ok' | 'warn' | 'fail'

function toolSteps(steps: AssistantStep[]) {
  return steps.filter((step) => step.stage === 'tool')
}

function recordTone(steps: AssistantStep[]): RecordTone {
  const statuses = toolSteps(steps).map((step) => step.status)
  if (statuses.some((status) => ['error', 'internal', 'timeout', 'llm', 'config', 'shape'].includes(status))) {
    return 'fail'
  }
  if (statuses.some((status) =>
    ['auth', 'blocked', 'not_workbench', 'diagram_kind', 'no_relation', 'no_binary', 'busy', 'refused', 'no_match'].includes(status))) {
    return 'warn'
  }
  return 'ok'
}

function recordElapsed(steps: AssistantStep[]) {
  if (!steps.length) return 0
  const last = steps[steps.length - 1]
  return last.startMs + last.durationMs
}

function stepTone(status: string): RecordTone {
  if (['error', 'internal', 'timeout', 'llm', 'config', 'shape'].includes(status)) return 'fail'
  if (['auth', 'blocked', 'not_workbench', 'diagram_kind', 'no_relation', 'no_binary', 'busy', 'refused', 'no_match'].includes(status)) {
    return 'warn'
  }
  return 'ok'
}

function formatRecordWhen(
  iso: string,
  locale: string,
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
  return date.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export default function AiAssistant({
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
}: AiAssistantProps) {
  const { locale, app } = useLocale()
  const a = app.assistant
  const panelId = useId()
  const [view, setView] = useState<'chat' | 'review' | 'records'>('chat')
  const [records, setRecords] = useState<AssistantRecord[]>([])
  const [recordState, setRecordState] = useState<'loading' | 'ready' | 'error'>('ready')
  const [sessionRecords, setSessionRecords] = useState<AssistantRecord[]>([])
  const zh = locale === 'zh'
  const visibleRecords = token ? records : sessionRecords
  useEffect(() => {
    if (!open || view !== 'records' || !token) return
    const controller = new AbortController()
    setRecordState('loading')
    assistantRecords(token, controller.signal).then(items => {
      if (!controller.signal.aborted) { setRecords(items); setRecordState('ready') }
    }).catch(() => { if (!controller.signal.aborted) setRecordState('error') })
    return () => controller.abort()
  }, [open, view, token, sessionRecords])
  const [checkRequest, setCheckRequest] = useState(0)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const turnRequest = useRef<AbortController | null>(null)
  useEffect(() => () => { turnRequest.current?.abort() }, [token, variant, workbench?.diagramKind])
  const [proposal, setProposal] = useState<Proposal>()
  const [choices, setChoices] = useState<Proposal[]>([])
  const [renameChoices, setEditChoices] = useState<EditPlan[]>([])
  const [renamePlan, setEditPlan] = useState<EditPlan>()
  const [renameUndo, setRenameUndo] = useState<EditPlan>()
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
  const showQuick = messages.length <= 2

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
        sessionStorage.setItem(ASSIST_POS_KEY, JSON.stringify(current))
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

  const push = (
    role: Role,
    text: string,
    band?: AssistantBand,
    extra?: { topic?: string; trace?: Record<string, unknown> },
  ) => {
    setMessages((prev) => [
      ...prev,
      { id: nextId(), role, text, band, topic: extra?.topic, trace: extra?.trace },
    ])
  }

  const historyPayload = () =>
    messages
      .filter((item) => item.role === 'user' || item.role === 'bot')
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

  const ask = async (text: string) => {
    const cleaned = text.trim()
    if (!cleaned || busy) return
    const request = new AbortController()
    turnRequest.current = request
    push('user', cleaned)
    setDraft('')
    setProposal(undefined)
    setChoices([])
    setBusy(true)
    setEditChoices([])
    setEditPlan(undefined)
    try {
      const erDraft = variant === 'workbench' && workbench?.applyCardinality ? workbench.spec : undefined
      const kind = workbench?.diagramKind ?? 'er'
      const renameSource = variant === 'workbench' ? (kind === 'usecase' ? workbench?.useCaseSpec : workbench?.spec) : undefined
      const turn = await assistantTurn({
        signal: request.signal,
        message: cleaned,
        surface: variant,
        locale,
        diagram_kind: variant === 'workbench' ? workbench?.diagramKind ?? 'er' : 'er',
        spec: kind === 'usecase' && workbench?.useCaseSpec ? toUseCaseJson(workbench.useCaseSpec) : erDraft ? toJsonSpec(erDraft) : null,
        token,
        history: historyPayload(),
      })
      if (request.signal.aborted) return

      if (turn.actions.some((item) => item.type === 'open_review')) {
        if (turn.messages.length === 1) setView('review')
        if (workbench?.spec.entities.length) setCheckRequest((previous) => previous + 1)
      }

      const steps = turn.trace?.steps
      if (Array.isArray(steps)) {
        const now = Date.now()
        setSessionRecords(items => [{ id: now, created: new Date(now).toISOString(), steps: steps as AssistantStep[] }, ...items].slice(0, 30))
      }
      for (const item of turn.messages) {
        const trace = item.trace ?? turn.trace
        const topic = typeof trace?.topic === 'string' ? trace.topic : undefined
        push('bot', item.text, item.band ?? turn.band, { topic, trace })
      }

      if (renameSource) {
        const plans = turn.actions.filter(item => ['rename', 'add_attribute', 'delete_attribute', 'usecase_link', 'usecase_node'].includes(item.type)).flatMap(item =>
          (item.choices ?? []).flatMap(choice => (item.type === 'usecase_node' ? buildUseCaseNodePlan(renameSource, choice)
            : item.type === 'usecase_link' ? buildUseCaseLinkPlan(renameSource, choice)
            : item.type === 'delete_attribute' ? buildDeleteAttributePlan(renameSource, choice)
            : item.type === 'add_attribute' ? buildAttributePlan(renameSource, choice) : buildRenamePlan(renameSource, choice, kind)) ?? []))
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
      push('bot', error instanceof ApiError ? error.message : a.turnFailed, 'refuse')
    } finally {
      if (turnRequest.current === request) turnRequest.current = null
      setBusy(false)
    }
  }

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
    const current = planned.kind === 'usecase' ? workbench.useCaseSpec : workbench.spec
    if (variant !== 'workbench' || (workbench.diagramKind ?? 'er') !== planned.kind || current !== planned.source) {
      setEditPlan(undefined)
      setEditChoices([])
      setRenameUndo(undefined)
      push('bot', zh ? '草稿已变化，请重新提出修改；撤销也不会覆盖后续编辑。' : 'Draft changed. Request a new edit; undo will not overwrite later edits.')
      return
    }
    setBusy(true)
    try {
      const applied = await workbench.applyRename(planned.source, planned.draft, planned.kind)
      if (applied) {
        setEditPlan(undefined)
        setEditChoices([])
        setRenameUndo(undo ? undefined : { ...planned, source: planned.draft, draft: planned.source })
        push('bot', undo ? (zh ? '已撤销修改并重新排版。' : 'Edit undone and layout updated.') : planned.operation === 'add_attribute'
          ? (zh ? '已添加属性并重新排版。' : 'Attribute added and layout updated.')
          : planned.operation === 'delete_attribute' ? (zh ? '已删除属性并重新排版，可撤销。' : 'Attribute deleted and layout updated. Undo is available.')
          : planned.operation === 'add_actor' || planned.operation === 'add_usecase' ? (zh ? '已新增对象及关联并重新排版，可撤销。' : 'Node and association added. Undo is available.')
          : planned.operation === 'add_link' || planned.operation === 'delete_link' ? (zh ? '已更新关联并重新排版，可撤销。' : 'Association updated and layout applied. Undo is available.')
          : (zh ? '已应用改名并重新排版。' : 'Rename applied and layout updated.'), 'product_tool')
      } else push('bot', zh ? '本次未应用，草稿或排版状态已变化；请检查提示后重试。' : 'Not applied. Check the draft and layout status before retrying.')
    } finally { setBusy(false) }
  }

  const renameTargetLabel = (target: string) => {
    const [kind, index, , attr] = target.split(':')
    const labels: Record<string, string> = zh
      ? { entity: '实体', relation: '联系', actor: '参与者', usecase: '用例' }
      : { entity: 'Entity', relation: 'Relation', actor: 'Actor', usecase: 'Use case' }
    return `${labels[kind] ?? ''} ${Number(index) + 1}${attr === undefined ? '' : ` / ${zh ? '属性' : 'Attribute'} ${Number(attr) + 1}`}`
  }

  const editSummary = (plan: EditPlan) => plan.operation === 'add_actor' || plan.operation === 'add_usecase'
    ? `${zh ? '新增' : 'Add'} ${plan.operation === 'add_actor' ? (zh ? '参与者' : 'Actor') : (zh ? '用例' : 'Use case')} ${plan.choice.newName}${plan.operation === 'add_actor' ? ` (${plan.choice.actorKind === 'secondary' ? (zh ? '辅助角色' : 'Secondary') : (zh ? '主要角色' : 'Primary')})` : ''} ↔ ${plan.choice.oldName} (${zh ? '自动重新排版' : 'Automatic layout'})`
    : plan.operation === 'add_link' || plan.operation === 'delete_link'
    ? `${plan.choice.oldName} ↔ ${plan.choice.newName}：${plan.operation === 'add_link' ? (zh ? '无关联 → 添加关联' : 'No association → Add') : (zh ? '已有关联 → 删除关联' : 'Existing association → Delete')}`
    : plan.operation === 'delete_attribute'
    ? `${renameTargetLabel(plan.choice.target)} ${plan.choice.owner}：${plan.choice.oldName} → ${zh ? '删除' : 'Delete'}`
    : plan.operation === 'add_attribute'
    ? `${renameTargetLabel(plan.choice.target)} ${plan.choice.oldName}：+ ${plan.choice.newName} (${plan.choice.pk ? (zh ? '主键' : 'Primary key') : (zh ? '普通属性' : 'Attribute')})`
    : `${plan.choice.owner ? `${plan.choice.owner} / ` : ''}${plan.choice.oldName} → ${plan.choice.newName}`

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
          </div>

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
                              <span className="ai-assist-record-tools" aria-label={labels.join(' → ')}>
                                {labels.map((label, index) => (
                                  <span key={`${record.id}-tool-${index}`} className="ai-assist-record-chip">
                                    {index > 0 ? <span className="ai-assist-record-arrow" aria-hidden="true">→</span> : null}
                                    <span>{label}</span>
                                  </span>
                                ))}
                                {tools.length > 1 ? (
                                  <span className="ai-assist-record-tag">
                                    {record.steps.some((step) => step.stage === 'loop')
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
                              const rowTone = step.stage === 'tool' ? stepTone(step.status) : 'ok'
                              return (
                                <li
                                  key={`${record.id}-${index}`}
                                  className={
                                    'ai-assist-record-step is-' + rowTone
                                    + (step.stage === 'tool' ? ' is-tool' : ' is-quiet')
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
              {variant === 'workbench' && workbench?.diagramKind === 'usecase' && (
                <section aria-label={a.reviewAria}>
                  <strong>{zh ? '用例图结构检查' : 'Use-case structure check'}</strong>
                  {workbench.issues.length ? <ul>{workbench.issues.map((issue, index) =>
                    <li key={index}>{issue.message}</li>)}</ul> : <p>{workbench.useCaseCount
                      ? (zh ? '当前草稿通过结构检查。' : 'The draft passed structural checks.')
                      : (zh ? '请先载入用例草稿。' : 'Open a use-case draft first.')}</p>}
                </section>)}
              {variant === 'workbench' && workbench && workbench.diagramKind !== 'usecase' && (
                <ModelAssistant
                  key={token ?? ''}
                  {...workbench}
                  token={token}
                  checkRequest={checkRequest}
                  onLocate={onLocate}
                />
              )}
            </div>
            {variant === 'welcome' && (
              <div className="ai-assist-links">
                <button type="button" className="ai-assist-link is-accent" onClick={onStart}>
                  {a.enterWorkbench}
                </button>
              </div>
            )}
          </div>

          <div className="ai-assist-body" hidden={view !== 'chat'}>
            <div className="ai-assist-messages" ref={listRef}>
              {messages.map((message) => (
                <div key={message.id} className={'ai-assist-bubble is-' + message.role}>
                  {message.role === 'bot' && message.band && (
                    <span className={'ai-assist-band is-' + message.band}>{bandLabel(message.band)}</span>
                  )}
                  <div className="ai-assist-text">{message.text}</div>
                  {message.trace?.tool === 'usage.explain' && <button type="button" className="btn btn-sm"
                    onClick={onUsage}>{zh ? '查看 Token 用量' : 'View token usage'}</button>}
                  {message.trace?.tool === 'draft.open_review' && !message.trace.blocked && <button type="button"
                    className="btn btn-sm" onClick={() => setView('review')}>{a.tabReview}</button>}
                  {message.role === 'bot' && traceBits(message.trace).length > 0 && (
                    <div className="ai-assist-trace">
                      {traceBits(message.trace).map((bit) => (
                        <span key={bit}>{bit}</span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
              {choices.length > 0 && (
                <div className="ai-assist-bubble is-bot">
                  <p>{a.cardinalityChooseRelation}</p>
                  {choices.map((choice) => (
                    <button type="button" className="btn btn-sm" key={choice.relationIndex}
                      onClick={() => selectProposal(choice)} disabled={busy}>
                      {a.cardinalityChoice(choice.relationIndex + 1, choice.relation, choice.target, choice.previous)}
                    </button>
                  ))}
                </div>
              )}
              {proposal && (
                <div className="ai-assist-bubble is-bot">
                  <p>{a.cardinalityProposal(proposal.relation, proposal.target, proposal.previous, proposal.card)}</p>
                  {!token && <p>{a.cardinalityLogin}</p>}
                  <button type="button" className="btn btn-sm btn-primary" disabled={busy || !token}
                    onClick={() => void applyProposal()}>{a.cardinalityApply}</button>
                  <button type="button" className="btn btn-sm" disabled={busy}
                    onClick={() => setProposal(undefined)}>{a.cardinalityCancel}</button>
                </div>
              )}
              {renameChoices.length > 0 && <div className="ai-assist-bubble is-bot">
                <p>{zh ? '请选择要修改的对象：' : 'Select the edit target:'}</p>
                {renameChoices.map(plan => <button type="button" className="btn btn-sm" key={plan.choice.target} disabled={busy}
                  onClick={() => { setEditPlan(plan); setEditChoices([]) }}>
                  {editSummary(plan)}
                </button>)}
              </div>}
              {renamePlan && <div className="ai-assist-bubble is-bot">
                <p>{editSummary(renamePlan)}</p>
                <button type="button" className="btn btn-sm btn-primary" disabled={busy || !token} onClick={() => void applyRenamePlan(renamePlan)}>{renamePlan.operation === 'add_actor' || renamePlan.operation === 'add_usecase' ? (zh ? '确认新增及关联' : 'Confirm node and association') : renamePlan.operation === 'add_link' || renamePlan.operation === 'delete_link' ? (zh ? '确认修改关联' : 'Confirm association edit') : renamePlan.operation === 'delete_attribute' ? (zh ? '确认删除属性' : 'Confirm attribute deletion') : renamePlan.operation === 'add_attribute' ? (zh ? '确认添加属性' : 'Confirm attribute') : (zh ? '确认改名' : 'Confirm rename')}</button>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setEditPlan(undefined)}>{zh ? '取消' : 'Cancel'}</button>
              </div>}
              {renameUndo && <button type="button" className="btn btn-sm" disabled={busy || !token} onClick={() => void applyRenamePlan(renameUndo, true)}>{renameUndo.operation === 'add_actor' || renameUndo.operation === 'add_usecase' ? (zh ? '撤销新增对象' : 'Undo new node') : renameUndo.operation === 'add_link' || renameUndo.operation === 'delete_link' ? (zh ? '撤销关联修改' : 'Undo association edit') : renameUndo.operation === 'delete_attribute' ? (zh ? '撤销删除属性' : 'Undo deleting attribute') : renameUndo.operation === 'add_attribute' ? (zh ? '撤销添加属性' : 'Undo adding attribute') : (zh ? '撤销上次改名' : 'Undo last rename')}</button>}
              {busy && <div className="ai-assist-bubble is-bot is-typing">{a.typing}</div>}
            </div>

            {showQuick && (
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
            )}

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
                {busy && turnRequest.current ? <button type="button" className="btn" onClick={() => turnRequest.current?.abort()}>{zh ? '停止' : 'Stop'}</button> : <button type="submit" className="btn btn-primary" disabled={busy || !draft.trim()}>
                  {a.send}
                </button>}
              </form>
              <div className="ai-assist-links">
                <button type="button" className="ai-assist-link is-accent" onClick={onStart}>
                  {variant === 'workbench' ? a.goDescribe : a.startDrawing}
                </button>
                <span className="ai-assist-dot" aria-hidden="true" />
                <button type="button" className="ai-assist-link" onClick={onSample}>
                  {variant === 'workbench' ? a.loadSample : a.trySample}
                </button>
                <span className="ai-assist-dot" aria-hidden="true" />
                <button type="button" className="ai-assist-link" onClick={onOpen}>
                  {variant === 'workbench' ? a.backHome : a.workbench}
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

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
