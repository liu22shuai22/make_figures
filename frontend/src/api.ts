import type { BusinessModel } from './compareBusiness'
import type { Finding, ReviewInput } from './compareReview'
import { channelHeaders } from './channelSession'
import { invalidateSession } from './auth'
import { apiBase, apiUrl } from './apiBase'
import { readAcceptance, readLayoutQuality, hasLayoutConflicts, type Acceptance, type LayoutQuality } from './generationFeedback'
import { DESCRIBE_TEXT_MAX } from './limits'
import type {
  CanvasRatio,
  RenderStyle,
  DiagramLayout,
  ImageFormat,
  JsonSpec,
  RenderedEntityImage,
  RenderedImage,
  SequenceJsonSpec,
  UseCaseJsonSpec,
} from './types'
import type { CardinalityChoice } from './assistantCardinality'
import type { Locale } from './locale'
import { clientCopy } from './apiClientCopy'
import type { AppCopy } from './locales/appCopy.types'

type ApiErrorKind = 'network' | 'timeout' | 'http' | 'shape' | 'cancelled'
type RenderVariant = 'er' | 'usecase' | 'sequence'
type GenerateKind = 'business' | 'er' | 'usecase' | 'flow' | 'sequence'

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  readonly status?: number
  layoutQuality?: LayoutQuality

  constructor(message: string, kind: ApiErrorKind, status?: number) {
    super(message)
    this.name = 'ApiError'
    this.kind = kind
    this.status = status
  }
}

/** 后端出图上限为 55 秒，前端留出传输和解析图片的时间。 */
const RENDER_TIMEOUT_MS = 90_000
/** 后端模型调用和重试共用 120 秒预算，浏览器留出处理响应的时间。 */
const GENERATE_TIMEOUT_MS = 135_000

function diagramLabel(c: AppCopy['client'], kind: GenerateKind): string {
  switch (kind) {
    case 'business':
      return c.businessModel
    case 'usecase':
      return c.diagramUc
    case 'flow':
      return c.diagramFlow
    case 'sequence':
      return c.diagramSeq
    default:
      return c.diagramEr
  }
}

function specLabel(c: AppCopy['client'], kind: GenerateKind): string {
  switch (kind) {
    case 'business':
      return c.businessModel
    case 'usecase':
      return c.specUc
    case 'flow':
      return c.specFlow
    case 'sequence':
      return c.specSeq
    default:
      return c.specEr
  }
}

function renderFields(c: AppCopy['client'], variant: RenderVariant): string {
  switch (variant) {
    case 'usecase':
      return c.renderValidationFieldsUc
    case 'sequence':
      return c.renderValidationFieldsSeq
    default:
      return c.renderValidationFieldsEr
  }
}

interface RawResponse {
  status: number
  data: unknown
  rawBody: string
}

interface ReviewFinding {
  kind: 'entity' | 'relation' | 'model'
  index: number | null
  message: string
}

export interface ModelReview {
  structural: ReviewFinding[]
  status: 'local'
}

export type AssistantBand = 'local_faq' | 'product_tool' | 'refuse' | 'open_review' | 'web_search' | 'model'

export interface EditSuggestion {
  version: 1
  id: string
  operation: 'rename' | 'add_attribute' | 'delete_attribute' | 'usecase_link' | 'usecase_node' | 'cardinality'
  draft_version: string
  diagram_kind: 'er' | 'usecase' | 'sequence'
  choices: Array<import('./assistantEdits').EditChoice | CardinalityChoice>
}

export interface AssistantTurnResult {
  edits?: EditSuggestion[]
  band: AssistantBand
  messages: Array<{ role: 'bot'; text: string; band?: AssistantBand; trace?: Record<string, unknown> }>
  actions: Array<{
    type: string
    choices?: Array<import('./assistantEdits').EditChoice | { type: string; diagram_kind?: string; spec?: unknown; ops?: unknown }>
    diagram_kind?: string
    spec?: unknown
    undo_spec?: unknown
    summary?: string
    ops?: unknown
    items?: unknown
    plan?: unknown
    paper?: { id: string; title?: string; body?: string; updated_at?: string }
    artifacts?: Array<{ id: string; filename?: string; download_url: string; media_type?: string; bytes?: number }>
  }>
  cardinality: { choices: CardinalityChoice[]; model: string } | null
  trace?: Record<string, unknown>
  session_id?: string
  job_id?: string
}

export interface AssistantSchedule {
  id: string
  title: string
  skill_id: string
  repeat: 'daily' | 'weekly'
  hour: number
  minute: number
  tz_offset: number
  enabled: boolean
  next_run: string
  last_run: string | null
  last_status: string | null
  last_error: string | null
  last_job_id: string | null
}

export interface AssistantJob {
  id: string
  session_id?: string | null
  kind: string
  status: string
  created: string
  updated: string
  progress?: { text?: string }
  result?: AssistantTurnResult | null
}

export interface AssistantStep {
  stage: string
  name: string
  status: string
  startMs: number
  durationMs: number
  args?: string
}

export interface AssistantRecord {
  id: number
  created: string
  steps: AssistantStep[]
}

export async function assistantRecords(token: string, signal: AbortSignal): Promise<AssistantRecord[]> {
  const response = await fetch(apiUrl('/api/assistant/traces'), {
    headers: { Authorization: `Bearer ${token}` }, signal, cache: 'no-store',
  })
  if (!response.ok) throw new Error(String(response.status))
  return (await response.json()).turns
}

export async function assistantTurn(input: {
  message: string
  surface: 'welcome' | 'workbench'
  locale: Locale
  diagram_kind?: string
  spec?: JsonSpec | UseCaseJsonSpec | SequenceJsonSpec | import('./flowSpec').FlowSpec | null
  token?: string
  signal?: AbortSignal
  source_text?: string
  onEvent?: (event: { type: string; text?: string; id?: string }) => void
  history?: Array<{ role: 'user' | 'bot'; text: string; band?: string; topic?: string }>
  session_id?: string
  thinking?: boolean
  thinking_budget?: 'low' | 'medium' | 'high'
}): Promise<AssistantTurnResult> {
  const result = await postJson(
    '/api/assistant/turn',
    {
      message: input.message,
      source_text: input.source_text ?? '',
      surface: input.surface,
      locale: input.locale,
      diagram_kind: input.diagram_kind ?? 'er',
      spec: input.spec ?? null,
      history: input.history ?? [],
      session_id: input.session_id,
      thinking: Boolean(input.thinking),
      thinking_budget: input.thinking_budget ?? 'medium',
    },
    {
      token: input.token,
      onEvent: input.onEvent,
      signal: input.signal,
      timeoutMs: 600_000,
      timeoutMessage: clientCopy().assistantTurnTimeout,
    },
  )
  if (!isOk(result.status)) {
    const c = clientCopy()
    const detail =
      result.status === 404
        ? c.assistantPlaneMissing
        : detailToText(detailOf(result.data)) || c.assistantUnavailable
    throw new ApiError(detail, 'http', result.status)
  }
  const body = result.data as AssistantTurnResult | null
  if (import.meta.env.DEV) {
    const observation = (result.data as { stream_observation?: Record<string, unknown> } | null)?.stream_observation
    if (observation) {
      const metrics = Object.fromEntries(['answer_events', 'reasoning_events', 'first_answer_ms', 'result_ms']
        .map(key => [key, typeof observation[key] === 'number' && Number.isFinite(observation[key]) ? observation[key] : null]))
      console.info('Assistant stream observation', JSON.stringify(metrics))
    }
  }
  if (
    !body ||
    !['local_faq', 'product_tool', 'refuse', 'open_review', 'web_search', 'model'].includes(body.band) ||
    !Array.isArray(body.messages) ||
    body.messages.some((item) => !item || item.role !== 'bot' || typeof item.text !== 'string')
  ) {
    throw new ApiError(clientCopy().assistantInvalidResult, 'shape')
  }
  if (body.edits !== undefined && (!Array.isArray(body.edits) || body.edits.some(edit =>
    !edit || edit.version !== 1 || typeof edit.id !== 'string' || typeof edit.draft_version !== 'string'
    || edit.diagram_kind !== (input.diagram_kind ?? 'er')
    || !['rename', 'add_attribute', 'delete_attribute', 'usecase_link', 'usecase_node', 'cardinality'].includes(edit.operation)
    || !Array.isArray(edit.choices)))) throw new ApiError(clientCopy().assistantInvalidEdits, 'shape')
  const cardinalityEdit = body.edits?.find(edit => edit.operation === 'cardinality')
  return {
    band: body.band,
    messages: body.messages,
    actions: body.edits?.length ? [
      ...(Array.isArray(body.actions) ? body.actions.filter(a => !['rename', 'add_attribute', 'delete_attribute', 'usecase_link', 'usecase_node'].includes(a.type)) : []),
      ...body.edits.filter(e => e.operation !== 'cardinality').map(e => ({ type: e.operation, choices: e.choices as import('./assistantEdits').EditChoice[] })),
    ] : Array.isArray(body.actions) ? body.actions : [],
    edits: body.edits,
    cardinality: cardinalityEdit ? {
      choices: cardinalityEdit.choices as CardinalityChoice[], model: body.cardinality?.model ?? '',
    } : body.cardinality ?? null,
    trace: body.trace,
    session_id: typeof body.session_id === 'string' ? body.session_id : undefined,
    job_id: typeof body.job_id === 'string' ? body.job_id : undefined,
  }
}

export interface AssistantSession {
  id: string
  title: string
  created: string
  updated: string
  parent_id?: string | null
  fork_seq?: number | null
  kind: string
  surface: string
}

export interface AssistantSessionView {
  session: AssistantSession
  events: Array<{ seq: number; ts: string; type: string; payload: Record<string, unknown> }>
  view: {
    messages: Array<{ role: 'user' | 'bot'; text: string; band?: string; seq: number }>
    changeset?: Record<string, unknown> | null
    plan?: unknown
  }
}

async function assistantSessionFetch(path: string, token: string, init?: RequestInit) {
  const response = await fetch(apiUrl(path), {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
    cache: 'no-store',
  })
  if (!response.ok) {
    throw new ApiError(
      detailToText(detailOf(await response.json().catch(() => null))) || clientCopy().sessionReadFailed,
      'http',
      response.status,
    )
  }
  return response.json()
}

export async function assistantSessions(token: string, signal?: AbortSignal): Promise<{ sessions: AssistantSession[]; save: boolean }> {
  return assistantSessionFetch('/api/assistant/sessions', token, { signal })
}

export async function assistantSession(token: string, id: string, signal?: AbortSignal): Promise<AssistantSessionView> {
  return assistantSessionFetch(`/api/assistant/sessions/${id}`, token, { signal })
}

export async function assistantSessionFork(token: string, id: string, seq: number): Promise<AssistantSessionView> {
  return assistantSessionFetch(`/api/assistant/sessions/${id}/fork?seq=${seq}`, token, { method: 'POST' })
}

export async function assistantSessionMark(token: string, id: string, type: 'changeset_confirmed' | 'changeset_rejected' | 'applied' | 'undo' | 'stopped') {
  return assistantSessionFetch(`/api/assistant/sessions/${id}/mark`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type }),
  })
}

export async function assistantSessionDelete(token: string, id: string) {
  return assistantSessionFetch(`/api/assistant/sessions/${id}`, token, { method: 'DELETE' })
}

export async function assistantDraftUpload(token: string, diagramKind: string, spec: unknown) {
  return assistantSessionFetch('/api/assistant/draft', token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diagram_kind: diagramKind, spec }),
  })
}

export async function assistantDraftPending(token: string, signal?: AbortSignal): Promise<Record<string, unknown> | null> {
  const body = await assistantSessionFetch('/api/assistant/draft/pending', token, { signal })
  return body.changeset && typeof body.changeset === 'object' ? body.changeset as Record<string, unknown> : null
}

export async function assistantDraftPendingClear(token: string) {
  return assistantSessionFetch('/api/assistant/draft/pending/clear', token, { method: 'POST' })
}

export interface AssistantApiToken {
  id: string
  prefix: string
  created: string
  last_used?: string | null
}

export async function assistantTokens(token: string, signal?: AbortSignal): Promise<AssistantApiToken[]> {
  const body = await assistantSessionFetch('/api/assistant/tokens', token, { signal })
  return Array.isArray(body.tokens) ? body.tokens : []
}

export async function assistantTokenCreate(token: string): Promise<AssistantApiToken & { token: string }> {
  return assistantSessionFetch('/api/assistant/tokens', token, { method: 'POST' })
}

export async function assistantTokenRevoke(token: string, id: string) {
  return assistantSessionFetch(`/api/assistant/tokens/${id}`, token, { method: 'DELETE' })
}

export async function assistantSessionSave(token: string, save: boolean) {
  return assistantSessionFetch('/api/assistant/sessions/settings', token, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ save }),
  })
}

async function scheduleRequest(token: string, path: string, init?: RequestInit) {
  const response = await fetch(apiUrl(path), {
    ...init,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      ...channelHeaders(token, true),
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  })
  const text = await response.text()
  let data: unknown = null
  try { data = text ? JSON.parse(text) : null } catch { /* ignore */ }
  if (!response.ok) {
    const detail = data && typeof data === 'object' && 'detail' in data && typeof (data as { detail: unknown }).detail === 'string'
      ? (data as { detail: string }).detail
      : clientCopy().scheduleRequestFailed
    throw new ApiError(detail, 'http', response.status)
  }
  return data
}

export async function assistantSchedules(token: string): Promise<AssistantSchedule[]> {
  const body = await scheduleRequest(token, '/api/assistant/schedules') as { schedules?: AssistantSchedule[] }
  return Array.isArray(body.schedules) ? body.schedules : []
}

export async function assistantScheduleCreate(
  token: string,
  body: { skill_id: string; repeat: 'daily' | 'weekly'; hour: number; minute?: number; tz_offset: number; title?: string; enabled?: boolean },
): Promise<AssistantSchedule> {
  return scheduleRequest(token, '/api/assistant/schedules', {
    method: 'POST',
    body: JSON.stringify(body),
  }) as Promise<AssistantSchedule>
}

export async function assistantScheduleUpdate(
  token: string,
  id: string,
  body: Partial<{ skill_id: string; repeat: 'daily' | 'weekly'; hour: number; minute: number; tz_offset: number; title: string; enabled: boolean }>,
): Promise<AssistantSchedule> {
  return scheduleRequest(token, `/api/assistant/schedules/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  }) as Promise<AssistantSchedule>
}

export async function assistantScheduleDelete(token: string, id: string) {
  return scheduleRequest(token, `/api/assistant/schedules/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function assistantJobs(token: string, signal?: AbortSignal): Promise<AssistantJob[]> {
  const body = await assistantSessionFetch('/api/assistant/jobs', token, { signal })
  return Array.isArray(body.jobs) ? body.jobs : []
}

export async function assistantJobStop(token: string, id: string) {
  return assistantSessionFetch(`/api/assistant/jobs/${id}/stop`, token, { method: 'POST' })
}

export async function assistantJobResume(token: string, id: string): Promise<AssistantJob> {
  return assistantSessionFetch(`/api/assistant/jobs/${id}/resume`, token, { method: 'POST' })
}

export async function assistantJobStream(
  token: string,
  id: string,
  options: { seq?: number; signal?: AbortSignal; onEvent?: (event: { type: string; text?: string; id?: string }) => void },
): Promise<AssistantTurnResult> {
  const response = await fetch(apiUrl(`/api/assistant/jobs/${id}/stream?seq=${options.seq ?? 0}`), {
    headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream', ...channelHeaders(token, true) },
    signal: options.signal,
    cache: 'no-store',
  })
  if (!response.ok || !response.body) throw new ApiError(clientCopy().jobStreamConnectFailed, 'http', response.status)
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let buffer = '', result: AssistantTurnResult | null = null
  try {
    while (!result) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      let boundary: number
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2)
        const data = frame.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n')
        if (!data) continue
        const event = JSON.parse(data)
        if (event.type === 'error') throw new ApiError(event.text || clientCopy().jobFailed, 'http', event.status)
        if (event.type === 'result') result = event.data
        else options.onEvent?.(event)
      }
      if (done) break
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  if (!result) throw new ApiError(clientCopy().jobStreamEnded, 'network')
  return result
}

/** Replay the ticked subset of an assistant changeset on the live draft; the server validates the result. */
export async function applyAssistantChangeset(
  token: string,
  diagramKind: string,
  spec: unknown,
  ops: Array<{ op: string; args: Record<string, unknown> }>,
): Promise<unknown> {
  const result = await postJson('/api/assistant/changeset', { diagram_kind: diagramKind, spec, ops }, {
    token, timeoutMs: 20_000, timeoutMessage: clientCopy().changesetTimeout,
  })
  if (!isOk(result.status)) {
    throw new ApiError(detailToText(detailOf(result.data)) || clientCopy().changesetApplyFailed, 'http', result.status)
  }
  const body = result.data as { spec?: unknown } | null
  if (!body || !body.spec) throw new ApiError(clientCopy().changesetInvalidDraft, 'shape')
  return body.spec
}

export interface UseCaseReviewFinding {
  kind: 'responsibility' | 'omission' | 'dependency'
  disposition: 'issue' | 'confirm'
  evidence: string
  message: string
  suggestion: string
}

export interface UseCaseReview {
  status: 'complete' | 'unavailable'
  findings: UseCaseReviewFinding[]
}

export async function reviewUseCaseSpec(text: string, spec: UseCaseJsonSpec, token: string): Promise<UseCaseReview> {
  const result = await postJson('/api/assistant/review-usecase', { text, spec }, {
    token, timeoutMs: 32_000, timeoutMessage: clientCopy().reviewUseCaseTimeout,
  })
  if (!isOk(result.status)) {
    const c = clientCopy()
    const detail = detailToText(detailOf(result.data))
    const hint = result.status === 422 && detail ? c.reviewUseCaseFixDraft(detail) :
      result.status === 503 && detail ? detail :
      result.status === 401 ? c.reviewUseCaseLogin : c.reviewUseCaseUnavailable
    throw new ApiError(hint, 'http', result.status)
  }
  const body = result.data as UseCaseReview | null
  if (!body || !Array.isArray(body.findings) || (body.status !== 'complete' && body.status !== 'unavailable')) {
    throw new ApiError(clientCopy().reviewUseCaseInvalid, 'shape')
  }
  return body
}

export async function reviewSpec(spec: JsonSpec, token: string): Promise<ModelReview> {
  const result = await postJson('/api/assistant/review', { spec }, {
    token, timeoutMs: 60_000, timeoutMessage: clientCopy().reviewSpecTimeout,
  })
  if (!isOk(result.status)) {
    const c = clientCopy()
    const hint = result.status === 401 ? c.reviewSpecLogin :
      detailToText(detailOf(result.data)) || c.reviewSpecUnavailable
    throw new ApiError(hint, 'http', result.status)
  }
  const body = result.data as ModelReview | null
  if (!body || !Array.isArray(body.structural) || body.status !== 'local') {
    throw new ApiError(clientCopy().reviewSpecInvalid, 'shape')
  }
  return body
}

/** 统一的 POST JSON：只处理网络层与解析层，状态码语义交给调用方 */
async function postJson(
  path: string,
  payload: unknown,
  options: { timeoutMs: number; timeoutMessage: string; token?: string; signal?: AbortSignal; onEvent?: (event: { type: string; text?: string }) => void },
): Promise<RawResponse> {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  options.signal?.addEventListener('abort', cancel, { once: true })
  if (options.signal?.aborted) controller.abort()
  const timer = window.setTimeout(() => controller.abort(), options.timeoutMs)
  try {
    const needsChannel = path.startsWith('/api/generate') || path.startsWith('/api/assistant/')
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(needsChannel ? channelHeaders(options.token, path.startsWith('/api/assistant/')) : {}) }
    if (options.token) headers.Authorization = `Bearer ${options.token}`
    if (options.onEvent) headers.Accept = 'text/event-stream'
    let response: Response
    try {
      response = await fetch(apiUrl(path), {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
      if (response.status === 401) invalidateSession(options.token)
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') {
        throw new ApiError(
          options.signal?.aborted ? clientCopy().requestStopped : options.timeoutMessage,
          options.signal?.aborted ? 'cancelled' : 'timeout',
        )
      }
      throw new ApiError(clientCopy().networkHint, 'network')
    }

    if (response.ok && response.headers.get('content-type')?.includes('text/event-stream')) {
      if (!response.body) throw new ApiError(clientCopy().streamEmpty, 'shape')
      const reader = response.body.getReader(), decoder = new TextDecoder()
      let buffer = '', result: unknown = null, completed = false
      try {
        while (!completed) {
          const { value, done } = await reader.read()
          buffer += decoder.decode(value, { stream: !done })
          let boundary: number
          while ((boundary = buffer.indexOf('\n\n')) >= 0) {
            const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2)
            const data = frame.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n')
            if (!data) continue
            const event = JSON.parse(data)
            if (event.type === 'error') throw new ApiError(event.text || clientCopy().assistantExecFailed, 'http', event.status)
            if (event.type === 'result') { result = event.data; completed = true }
            else options.onEvent?.(event)
          }
          if (done) break
        }
        if (!completed) throw new ApiError(clientCopy().assistantStreamEnded, 'network')
        return { status: response.status, data: result, rawBody: '' }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
    }
    const rawBody = await response.text()
    let data: unknown = null
    if (rawBody.trim()) {
      try {
        data = JSON.parse(rawBody)
      } catch {
        data = null
      }
    }
    return { status: response.status, data, rawBody }
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') {
      throw new ApiError(
        options.signal?.aborted ? clientCopy().requestStopped : options.timeoutMessage,
        options.signal?.aborted ? 'cancelled' : 'timeout',
      )
    }
    if (error instanceof TypeError) throw new ApiError(clientCopy().networkHint, 'network')
    throw error
  } finally {
    options.signal?.removeEventListener('abort', cancel)
    window.clearTimeout(timer)
  }
}

const isOk = (status: number) => status >= 200 && status < 300

/** FastAPI 的 detail 可能是字符串，也可能是校验错误数组 */
function detailToText(detail: unknown): string | null {
  if (typeof detail === 'string' && detail.trim()) return detail.trim()
  if (Array.isArray(detail)) {
    const parts = detail
      .map((item) => {
        if (typeof item === 'string') return item
        if (item && typeof item === 'object') {
          const entry = item as { loc?: unknown; msg?: unknown }
          const loc = Array.isArray(entry.loc)
            ? entry.loc.map(String).filter((part) => part !== 'body' && part !== 'query').join('.')
            : ''
          const msg = typeof entry.msg === 'string' ? entry.msg : ''
          return [loc, msg].filter(Boolean).join('：')
        }
        return ''
      })
      .filter(Boolean)
    return parts.length ? parts.join('；') : null
  }
  if (detail && typeof detail === 'object') return JSON.stringify(detail)
  return null
}

function detailOf(data: unknown): unknown {
  return data && typeof data === 'object' ? (data as { detail?: unknown }).detail : undefined
}

/** Vite 代理在后端未启动时会返回 500/502 且响应体是 HTML */
const looksLikeHtml = (rawBody: string) => !rawBody.trim().startsWith('{')

/* ------------------------------ 出图 ------------------------------ */

function messageForRenderFailure(status: number, detail: unknown, rawBody: string, variant: RenderVariant = 'er'): string {
  const c = clientCopy()
  const detailText = detailToText(detail)
  const diagram = diagramLabel(c, variant === 'usecase' ? 'usecase' : variant === 'sequence' ? 'sequence' : 'er')
  switch (status) {
    case 401:
      return detailText || c.loginRenderOrGen(diagram)
    case 413:
      if (variant === 'usecase') return c.renderPayloadTooLargeUc
      if (variant === 'sequence') return c.renderPayloadTooLargeSeq
      return c.renderPayloadTooLarge
    case 422:
      if (detailText?.includes('零交叉')) return detailText
      return detailText
        ? c.renderValidationWithDetail(detailText)
        : c.renderValidationGeneric(renderFields(c, variant))
    case 503:
      return c.renderBusy503
    case 504:
      if (variant === 'usecase') return c.renderTimeout504Uc
      if (variant === 'sequence') return c.renderTimeout504Seq
      return c.renderTimeout504
    default:
      break
  }
  if (looksLikeHtml(rawBody)) {
    return apiBase() ? c.serverUnavailable(status) : c.backendLocalDown(status)
  }
  if (status >= 500) {
    return detailText
      ? c.renderFailedWithDetail(status, detailText)
      : c.renderFailedGeneric(status)
  }
  return detailText ? c.httpFailedWithDetail(status, detailText) : c.httpFailed(status)
}

export type RenderFontOption = {
  id: RenderStyle['font']
  label: string
  file?: string
}

/** Known logical font ids the UI may accept; not the same as “installed on this host”. */
function knownRenderFonts(): RenderFontOption[] {
  const c = clientCopy()
  return [
    { id: 'simsun', label: c.fontSimSun },
    { id: 'simhei', label: c.fontSimHei },
    { id: 'msyh', label: c.fontMsyh },
    { id: 'simkai', label: c.fontSimKai },
    { id: 'simfang', label: c.fontSimFang },
  ]
}

/** When /api/fonts is unavailable, only offer the safest default — never advertise unconfirmed faces. */
export function safeFontFallback(): RenderFontOption[] {
  const c = clientCopy()
  return [{ id: 'simsun', label: c.fontSimSun }]
}

/** 欢迎页发现渠道问卷：服务端是否开启汇总（默认关）。 */
export async function fetchDiscoveryCollect(signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(apiUrl('/api/discovery/config'), { signal, cache: 'no-store' })
    if (!response.ok) return false
    const data = (await response.json()) as { collect?: boolean }
    return Boolean(data.collect)
  } catch {
    return false
  }
}

/** Fire-and-forget；collect 关闭或网络失败时静默。 */
export function submitDiscovery(payload: {
  channel?: string
  dismissed?: boolean
  locale: Locale
  clientId?: string
  token?: string
}): void {
  void (async () => {
    try {
      if (!(await fetchDiscoveryCollect())) return
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (payload.token) headers.Authorization = `Bearer ${payload.token}`
      await fetch(apiUrl('/api/discovery'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          channel: payload.channel ?? null,
          dismissed: Boolean(payload.dismissed),
          locale: payload.locale,
          client_id: payload.clientId ?? null,
        }),
      })
    } catch {
      /* 统计失败不影响关弹窗 */
    }
  })()
}

/** GET /api/fonts — only fonts the current host can open. */
export async function fetchRenderFonts(signal?: AbortSignal): Promise<RenderFontOption[]> {
  try {
    const response = await fetch(apiUrl('/api/fonts'), { signal, cache: 'no-store' })
    if (!response.ok) return safeFontFallback()
    const data = await response.json() as { fonts?: Array<{ id?: string; label?: string; file?: string }> }
    const allowed = new Set(knownRenderFonts().map((item) => item.id))
    const fonts = (data.fonts || [])
      .filter((item): item is { id: RenderStyle['font']; label: string; file?: string } =>
        typeof item?.id === 'string' && allowed.has(item.id as RenderStyle['font']) && typeof item.label === 'string')
      .map((item) => ({ id: item.id, label: item.label, file: item.file }))
    return fonts.length ? fonts : safeFontFallback()
  } catch {
    return safeFontFallback()
  }
}

interface RenderResponse {
  layoutQuality?: LayoutQuality
  overview: RenderedImage
  entities: RenderedEntityImage[]
  layout?: DiagramLayout
}

function readRenderBody(data: unknown): RenderResponse {
  const body = data as Partial<RenderResponse> | null
  if (!body || typeof body !== 'object' || !body.overview?.url) {
    throw new ApiError(clientCopy().renderMissingOverview, 'shape')
  }
  return {
    overview: { filename: body.overview.filename, url: body.overview.url },
    layout: body.layout,
    layoutQuality: readLayoutQuality(body.layoutQuality),
    entities: Array.isArray(body.entities)
      ? body.entities
          .filter((item) => item && item.url)
          .map((item) => ({ entity: item.entity, filename: item.filename, url: item.url, frame: item.frame }))
      : [],
  }
}

/** 三种图共用出图请求壳；错误文案由 rewrite 按图种微调。 */
async function postRender(
  path: string,
  payload: object,
  format: ImageFormat | 'pdf',
  ratio: CanvasRatio,
  token: string,
  style: RenderStyle | undefined,
  signal: AbortSignal | undefined,
  variant: RenderVariant = 'er',
): Promise<RenderResponse> {
  const query = new URLSearchParams({ format, aspect: ratio })
  const result = await postJson(`${path}?${query}`, { ...payload, renderStyle: style }, {
    signal,
    token,
    timeoutMs: RENDER_TIMEOUT_MS,
    timeoutMessage: clientCopy().renderTimeout,
  })

  if (!isOk(result.status)) {
    const detail = detailToText(detailOf(result.data))
    const base = result.status === 500 && detail
      ? detail
      : messageForRenderFailure(result.status, detailOf(result.data), result.rawBody, variant)
    const error = new ApiError(base, 'http', result.status)
    error.layoutQuality = readLayoutQuality((result.data as { layoutQuality?: unknown } | null)?.layoutQuality)
    if (hasLayoutConflicts(error.layoutQuality)) {
      const c = clientCopy()
      error.message = c.layoutIncomplete(detail || c.layoutConflictFallback)
    }
    throw error
  }

  return readRenderBody(result.data)
}

/**
 * POST /api/render，查询参数指定图片格式和整体图画布比例。
 * 请求体直接是规格对象；响应里 overview/entities 的 url 都是 data URL。
 */
export async function renderSpec(payload: JsonSpec, format: ImageFormat | 'pdf', ratio: CanvasRatio, token: string, style?: RenderStyle, signal?: AbortSignal): Promise<RenderResponse> {
  return postRender('/api/render', payload, format, ratio, token, style, signal)
}

/* --------------------------- 自然语言生成 --------------------------- */

function messageForGenerateFailure(status: number, detail: unknown, rawBody: string, kind: GenerateKind = 'er'): string {
  const c = clientCopy()
  const detailText = detailToText(detail)
  const diagram = diagramLabel(c, kind)
  switch (status) {
    case 401:
      return detailText || c.loginRenderOrGen(diagram)
    case 404:
      return kind === 'er' ? c.generateNoApi404 : c.generateMissingEndpoint(diagram)
    case 413:
      return c.describeTooLong
    case 422:
      return detailText
        ? c.generateValidationWithDetail(detailText, DESCRIBE_TEXT_MAX)
        : c.generateValidationGeneric(DESCRIBE_TEXT_MAX)
    case 502:
      if (detailText?.startsWith('模型规格未通过校验')) return detailText
      if (detailText?.startsWith('硅基流动主入口和备用入口均未成功')) return detailText
      if (detailText?.includes('HTTP 401')) return c.modelKeyRejected
      if (detailText?.includes('RemoteDisconnected')) return c.modelDisconnected
      return detailText ? c.generateFailed502(detailText) : c.generateFailed502Generic
    case 503:
      return detailText ? c.generateFailed503(detailText) : c.generateFailed503Generic
    case 504:
      return detailText ? c.generateFailed504(detailText) : c.generateFailed504Generic
    default:
      break
  }
  if (looksLikeHtml(rawBody)) {
    return apiBase() ? c.serverUnavailable(status) : c.backendLocalDown(status)
  }
  if (status >= 500) {
    return detailText ? c.generateFailedHttp(status, detailText) : c.generateFailedHttpSimple(status)
  }
  return c.generateFailedStatus(status, detailText ? c.generateFailedStatusDetail(detailText) : '')
}

type GenerateResult = { spec: unknown; acceptance?: Acceptance; reviewNotes?: string[] }

async function postGenerate(
  path: string,
  text: string,
  token: string,
  signal: AbortSignal | undefined,
  opts: {
    kind: GenerateKind
    business?: BusinessModel
    review?: ReviewInput
    includeReviewNotes?: boolean
  },
): Promise<GenerateResult> {
  const result = await postJson(
    path,
    { text, business: opts.business, review: opts.review },
    {
      signal,
      token,
      timeoutMs: GENERATE_TIMEOUT_MS,
      timeoutMessage: clientCopy().generateTimeout,
    },
  )

  if (!isOk(result.status)) {
    const message = messageForGenerateFailure(result.status, detailOf(result.data), result.rawBody, opts.kind)
    throw new ApiError(message, 'http', result.status)
  }

  const c = clientCopy()
  const spec = result.data && typeof result.data === 'object' ? (result.data as { spec?: unknown }).spec : undefined
  if (!spec || typeof spec !== 'object') {
    throw new ApiError(c.generateEmptySpec(specLabel(c, opts.kind)), 'shape')
  }
  const acceptance = readAcceptance((result.data as { acceptance?: unknown }).acceptance)
  if (!opts.includeReviewNotes) return { spec, acceptance }
  const notes = (spec as { reviewNotes?: unknown }).reviewNotes
  return {
    spec,
    acceptance,
    reviewNotes: Array.isArray(notes) ? notes.filter((item): item is string => typeof item === 'string') : [],
  }
}

/**
 * POST /api/generate  { "text": "..." }
 * 成功返回 { "spec": {...} }，这里只取出 spec，交给 parseSpec 解析。
 */
export async function generateSpec(text: string, token: string, signal?: AbortSignal, business?: BusinessModel): Promise<{ spec: unknown; acceptance?: Acceptance }> {
  return postGenerate('/api/generate', text, token, signal, { business, kind: 'er' })
}

/** POST /api/generate-usecase → { spec } */
export async function generateUseCaseSpec(text: string, token: string, signal?: AbortSignal, business?: BusinessModel): Promise<{ spec: unknown; acceptance?: Acceptance; reviewNotes: string[] }> {
  const result = await postGenerate('/api/generate-usecase', text, token, signal, {
    business, kind: 'usecase',
    includeReviewNotes: true,
  })
  return { spec: result.spec, acceptance: result.acceptance, reviewNotes: result.reviewNotes ?? [] }
}

/** POST /api/render-usecase */
export async function renderUseCaseSpec(
  payload: UseCaseJsonSpec,
  format: ImageFormat | 'pdf',
  ratio: CanvasRatio,
  token: string,
  style?: RenderStyle,
  signal?: AbortSignal,
): Promise<RenderResponse> {
  return postRender('/api/render-usecase', payload, format, ratio, token, style, signal, 'usecase')
}

/** POST /api/generate-sequence → { spec } */
export function generateFlowSpec(text: string, token: string, signal?: AbortSignal, business?: BusinessModel) {
  return postGenerate('/api/generate-flow', text, token, signal, { business, kind: 'flow' })
}

export async function generateSequenceSpec(text: string, token: string, signal?: AbortSignal, business?: BusinessModel): Promise<{ spec: unknown; acceptance?: Acceptance }> {
  return postGenerate('/api/generate-sequence', text, token, signal, { business, kind: 'sequence' })
}

/** POST /api/render-sequence */
export async function renderSequenceSpec(
  payload: SequenceJsonSpec,
  format: ImageFormat | 'pdf',
  ratio: CanvasRatio,
  token: string,
  style?: RenderStyle,
  signal?: AbortSignal,
): Promise<RenderResponse> {
  return postRender('/api/render-sequence', payload, format, ratio, token, style, signal, 'sequence')
}


export async function reviewComparison(text: string, review: ReviewInput, token: string, signal: AbortSignal) {
  const { spec } = await postGenerate('/api/generate-compare-review', text, token, signal, { kind: 'business', review })
  const findings = (spec as { findings?: Finding[] }).findings
  if (!Array.isArray(findings)) throw new ApiError(clientCopy().generateEmptySpec(clientCopy().businessModel), 'shape')
  return findings
}

export async function generateBusiness(text: string, token: string, signal: AbortSignal): Promise<BusinessModel> {
  const { spec } = await postGenerate('/api/generate-business', text, token, signal, { kind: 'business' })
  const data = spec as BusinessModel
  if (![data.roles, data.objects, data.steps, data.branches].every(group =>
    Array.isArray(group) && group.every(value => typeof value === 'string' && value.trim()))) {
    throw new ApiError(clientCopy().generateEmptySpec(clientCopy().businessModel), 'shape')
  }
  return data
}
