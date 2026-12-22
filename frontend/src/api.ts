import { channelHeaders } from './channelSession'
import { invalidateSession } from './auth'
import { apiBase, apiUrl } from './apiBase'
import { readAcceptance, readLayoutQuality, hasLayoutConflicts, type Acceptance, type LayoutQuality } from './generationFeedback'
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

type ApiErrorKind = 'network' | 'timeout' | 'http' | 'shape' | 'cancelled'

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

const NETWORK_HINT =
  '暂时连不上服务，请检查网络或稍后重试。'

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

export type AssistantBand = 'local_faq' | 'product_tool' | 'refuse' | 'open_review' | 'web_search'

export interface EditSuggestion {
  version: 1
  id: string
  operation: 'rename' | 'add_attribute' | 'delete_attribute' | 'usecase_link' | 'usecase_node' | 'cardinality'
  draft_version: string
  diagram_kind: 'er' | 'usecase' | 'sequence'
  choices: Array<import('./assistantEdits').EditChoice | CardinalityChoice>
}

export interface AssistantApplySpecAction {
  type: 'apply_spec'
  diagram_kind: 'er' | 'usecase' | 'sequence'
  spec: unknown
  undo_spec: unknown
  summary?: string
}

export interface AssistantTurnResult {
  edits?: EditSuggestion[]
  band: AssistantBand
  messages: Array<{ role: 'bot'; text: string; band?: AssistantBand; trace?: Record<string, unknown> }>
  actions: Array<{
    type: string
    choices?: import('./assistantEdits').EditChoice[]
    diagram_kind?: string
    spec?: unknown
    undo_spec?: unknown
    summary?: string
    ops?: unknown
    paper?: { id: string; title?: string; body?: string; updated_at?: string }
    artifacts?: Array<{ id: string; filename?: string; download_url: string; media_type?: string; bytes?: number }>
  }>
  cardinality: { choices: CardinalityChoice[]; model: string } | null
  trace?: Record<string, unknown>
}

export interface AssistantStep {
  stage: string
  name: string
  status: string
  startMs: number
  durationMs: number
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
  onEvent?: (event: { type: string; text?: string }) => void
  history?: Array<{ role: 'user' | 'bot'; text: string; band?: string; topic?: string }>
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
    },
    {
      token: input.token,
      onEvent: input.onEvent,
      signal: input.signal,
      timeoutMs: 130_000,
      timeoutMessage: '助手响应超时，请稍后重试。',
    },
  )
  if (!isOk(result.status)) {
    const detail =
      result.status === 404
        ? '当前后端缺少助手执行平面接口，请重启后端后再试。'
        : detailToText(detailOf(result.data)) || '助手暂时不可用。'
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
    !['local_faq', 'product_tool', 'refuse', 'open_review', 'web_search'].includes(body.band) ||
    !Array.isArray(body.messages) ||
    body.messages.some((item) => !item || item.role !== 'bot' || typeof item.text !== 'string')
  ) {
    throw new ApiError('助手未返回有效结果。', 'shape')
  }
  if (body.edits !== undefined && (!Array.isArray(body.edits) || body.edits.some(edit =>
    !edit || edit.version !== 1 || typeof edit.id !== 'string' || typeof edit.draft_version !== 'string'
    || edit.diagram_kind !== (input.diagram_kind ?? 'er')
    || !['rename', 'add_attribute', 'delete_attribute', 'usecase_link', 'usecase_node', 'cardinality'].includes(edit.operation)
    || !Array.isArray(edit.choices)))) throw new ApiError('助手编辑建议协议无效。', 'shape')
  const cardinalityEdit = body.edits?.find(edit => edit.operation === 'cardinality')
  return {
    band: body.band,
    messages: body.messages,
    actions: body.edits ? [
      ...(Array.isArray(body.actions) ? body.actions.filter(a => !['rename', 'add_attribute', 'delete_attribute', 'usecase_link', 'usecase_node'].includes(a.type)) : []),
      ...body.edits.filter(e => e.operation !== 'cardinality').map(e => ({ type: e.operation, choices: e.choices as import('./assistantEdits').EditChoice[] })),
    ] : Array.isArray(body.actions) ? body.actions : [],
    edits: body.edits,
    cardinality: cardinalityEdit ? {
      choices: cardinalityEdit.choices as CardinalityChoice[], model: body.cardinality?.model ?? '',
    } : body.cardinality ?? null,
    trace: body.trace,
  }
}

/** Replay the ticked subset of an assistant changeset on the live draft; the server validates the result. */
export async function applyAssistantChangeset(
  token: string,
  diagramKind: string,
  spec: unknown,
  ops: Array<{ op: string; args: Record<string, unknown> }>,
): Promise<unknown> {
  const result = await postJson('/api/assistant/changeset', { diagram_kind: diagramKind, spec, ops }, {
    token, timeoutMs: 20_000, timeoutMessage: '应用修改超时，请稍后重试。',
  })
  if (!isOk(result.status)) {
    throw new ApiError(detailToText(detailOf(result.data)) || '暂时无法应用所选修改。', 'http', result.status)
  }
  const body = result.data as { spec?: unknown } | null
  if (!body || !body.spec) throw new ApiError('助手未返回有效的草稿。', 'shape')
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
    token, timeoutMs: 32_000, timeoutMessage: '业务审查超时，可稍后重试。',
  })
  if (!isOk(result.status)) {
    const detail = detailToText(detailOf(result.data))
    const hint = result.status === 422 && detail ? `请先修正草稿：${detail}` :
      result.status === 503 && detail ? detail :
      result.status === 401 ? '请重新登录后再审查。' : '业务审查暂时不可用。'
    throw new ApiError(hint, 'http', result.status)
  }
  const body = result.data as UseCaseReview | null
  if (!body || !Array.isArray(body.findings) || (body.status !== 'complete' && body.status !== 'unavailable')) {
    throw new ApiError('助手未返回有效的用例审查结果。', 'shape')
  }
  return body
}

export async function reviewSpec(spec: JsonSpec, token: string): Promise<ModelReview> {
  const result = await postJson('/api/assistant/review', { spec }, {
    token, timeoutMs: 60_000, timeoutMessage: '结构检查超时，请稍后重试。',
  })
  if (!isOk(result.status)) {
    const hint = result.status === 401 ? '请重新登录后再运行 AI 审查。' :
      detailToText(detailOf(result.data)) || '暂时无法进行 AI 审查，请稍后重试。'
    throw new ApiError(hint, 'http', result.status)
  }
  const body = result.data as ModelReview | null
  if (!body || !Array.isArray(body.structural) || body.status !== 'local') {
    throw new ApiError('助手未返回有效的审查结果。', 'shape')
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
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(needsChannel ? channelHeaders(options.token) : {}) }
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
      if ((error as Error)?.name === 'AbortError') throw new ApiError(options.signal?.aborted ? '已停止本轮请求。' : options.timeoutMessage, options.signal?.aborted ? 'cancelled' : 'timeout')
      throw new ApiError(NETWORK_HINT, 'network')
    }

    if (response.ok && response.headers.get('content-type')?.includes('text/event-stream')) {
      if (!response.body) throw new ApiError('流式响应为空', 'shape')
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
            if (event.type === 'error') throw new ApiError(event.text || '助手执行失败', 'http', event.status)
            if (event.type === 'result') { result = event.data; completed = true }
            else options.onEvent?.(event)
          }
          if (done) break
        }
        if (!completed) throw new ApiError('助手连接提前结束，未采纳未完成的建议。', 'network')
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
    if ((error as Error)?.name === 'AbortError') throw new ApiError(options.signal?.aborted ? '已停止本轮请求。' : options.timeoutMessage, options.signal?.aborted ? 'cancelled' : 'timeout')
    if (error instanceof TypeError) throw new ApiError(NETWORK_HINT, 'network')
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

function messageForRenderFailure(status: number, detail: unknown, rawBody: string): string {
  const detailText = detailToText(detail)
  switch (status) {
    case 401:
      return detailText || '请先登录，再生成或排版 E-R 图。'
    case 413:
      return '规格请求太大（排版上限 128 KiB），请减少实体、属性或联系后再试。'
    case 422:
      if (detailText?.includes('零交叉')) return detailText
      return detailText
        ? `规格没通过后端校验：${detailText}。按提示修改左侧内容后重试。`
        : '规格没通过后端校验（422），请检查实体、属性、联系的字段。'
    case 503:
      return '后端正在为另一份规格出图，请等几秒再点「重新排版」。'
    case 504:
      return '排版超时，请减少实体或联系的数量后重试。'
    default:
      break
  }
  if (looksLikeHtml(rawBody)) {
    return apiBase()
      ? `服务器不可用（HTTP ${status}），请稍后重试。`
      : `后端服务不可用（HTTP ${status}）。请确认已在 127.0.0.1:8000 运行 python -m uvicorn api:app。`
  }
  if (status >= 500) {
    return detailText
      ? `出图失败（HTTP ${status}）：${detailText}。请检查后端的中文字体和运行日志。`
      : `后端出图进程出错（HTTP ${status}），请检查后端运行日志里的报错信息。`
  }
  return `请求失败（HTTP ${status}）${detailText ? `：${detailText}` : ''}。`
}

export type RenderFontOption = {
  id: RenderStyle['font']
  label: string
  file?: string
}

/** Known logical font ids the UI may accept; not the same as “installed on this host”. */
const KNOWN_RENDER_FONTS: RenderFontOption[] = [
  { id: 'simsun', label: '宋体' },
  { id: 'simhei', label: '黑体' },
  { id: 'msyh', label: '微软雅黑' },
  { id: 'simkai', label: '楷体' },
  { id: 'simfang', label: '仿宋' },
]

/** When /api/fonts is unavailable, only offer the safest default — never advertise 楷体等未确认字体. */
export const SAFE_FONT_FALLBACK: RenderFontOption[] = [
  { id: 'simsun', label: '宋体' },
]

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
    if (!response.ok) return SAFE_FONT_FALLBACK
    const data = await response.json() as { fonts?: Array<{ id?: string; label?: string; file?: string }> }
    const allowed = new Set(KNOWN_RENDER_FONTS.map((item) => item.id))
    const fonts = (data.fonts || [])
      .filter((item): item is { id: RenderStyle['font']; label: string; file?: string } =>
        typeof item?.id === 'string' && allowed.has(item.id as RenderStyle['font']) && typeof item.label === 'string')
      .map((item) => ({ id: item.id, label: item.label, file: item.file }))
    return fonts.length ? fonts : SAFE_FONT_FALLBACK
  } catch {
    return SAFE_FONT_FALLBACK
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
    throw new ApiError('后端返回的数据不完整（缺少 overview）。请检查后端版本。', 'shape')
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
  rewriteError?: (message: string, status: number, detail: string | null) => string,
): Promise<RenderResponse> {
  const query = new URLSearchParams({ format, aspect: ratio })
  const result = await postJson(`${path}?${query}`, { ...payload, renderStyle: style }, {
    signal,
    token,
    timeoutMs: RENDER_TIMEOUT_MS,
    timeoutMessage: '请求超时（90 秒），后端可能正忙，请稍后重试。',
  })

  if (!isOk(result.status)) {
    const detail = detailToText(detailOf(result.data))
    const base = rewriteError
      ? rewriteError(
          result.status === 500 && detail
            ? detail
            : messageForRenderFailure(result.status, detailOf(result.data), result.rawBody),
          result.status,
          detail,
        )
      : messageForRenderFailure(result.status, detailOf(result.data), result.rawBody)
    const error = new ApiError(base, 'http', result.status)
    error.layoutQuality = readLayoutQuality((result.data as { layoutQuality?: unknown } | null)?.layoutQuality)
    if (hasLayoutConflicts(error.layoutQuality)) {
      error.message = `排版未完成：${detailToText(detailOf(result.data)) || '仍有连线或标签冲突。'}`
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

function messageForGenerateFailure(status: number, detail: unknown, rawBody: string): string {
  const detailText = detailToText(detail)
  switch (status) {
    case 401:
      return detailText || '请先登录，再生成或排版 E-R 图。'
    case 404:
      return '后端还没有 /api/generate 接口（HTTP 404）。请更新 api.py 并重启 uvicorn 后再试。'
    case 413:
      return '描述太长，请精简后再试。'
    case 422:
      return detailText
        ? `描述没通过后端校验：${detailText}。请写 1–4000 字的系统描述后再试。`
        : '描述没通过后端校验（422），请写 1–4000 字的系统描述后再试。'
    case 502:
      if (detailText?.startsWith('模型规格未通过校验')) return detailText
      if (detailText?.startsWith('硅基流动主入口和备用入口均未成功')) return detailText
      if (detailText?.includes('HTTP 401')) {
        return '模型服务拒绝了 API Key（401）。请在后端终端重新输入当前服务商的 API Key，再试一次。'
      }
      if (detailText?.includes('RemoteDisconnected')) {
        return '模型服务的连接提前断开，请稍后用原描述重试。'
      }
      return detailText ? `生成失败（502）：${detailText}` : '模型服务请求失败（502），请稍后重试。'
    case 503:
      return detailText
        ? `暂时无法生成（503）：${detailText}。`
        : '模型未配置或正忙（503），请确认后端已配置模型 API Key，或稍后重试。'
    case 504:
      return detailText ? `生成超时（504）：${detailText}` : '等待模型响应超时（504），请稍后重试。'
    default:
      break
  }
  if (looksLikeHtml(rawBody)) {
    return apiBase()
      ? `服务器不可用（HTTP ${status}），请稍后重试。`
      : `后端服务不可用（HTTP ${status}）。请确认已在 127.0.0.1:8000 运行 python -m uvicorn api:app。`
  }
  if (status >= 500) {
    return detailText ? `生成失败（HTTP ${status}）：${detailText}` : `生成失败（HTTP ${status}），请查看后端日志。`
  }
  return `生成失败（HTTP ${status}）${detailText ? `：${detailText}` : ''}。`
}

type GenerateResult = { spec: unknown; acceptance?: Acceptance; reviewNotes?: string[] }

async function postGenerate(
  path: string,
  text: string,
  token: string,
  signal: AbortSignal | undefined,
  opts: {
    missingLabel: string
    emptySpecLabel: string
    replaceErLabel?: string
    includeReviewNotes?: boolean
  },
): Promise<GenerateResult> {
  const result = await postJson(
    path,
    { text },
    {
      signal,
      token,
      timeoutMs: GENERATE_TIMEOUT_MS,
      timeoutMessage: '等待模型响应超过 135 秒，请稍后重试。',
    },
  )

  if (!isOk(result.status)) {
    const base = result.status === 404 && opts.replaceErLabel
      ? `后端缺少「生成${opts.missingLabel}」接口，请检查当前后端版本。`
      : messageForGenerateFailure(result.status, detailOf(result.data), result.rawBody)
    const message = opts.replaceErLabel ? base.replace('E-R 图', opts.replaceErLabel) : base
    throw new ApiError(message, 'http', result.status)
  }

  const spec = result.data && typeof result.data === 'object' ? (result.data as { spec?: unknown }).spec : undefined
  if (!spec || typeof spec !== 'object') {
    throw new ApiError(`后端返回的数据里没有${opts.emptySpecLabel}。请检查后端版本。`, 'shape')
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
export async function generateSpec(text: string, token: string, signal?: AbortSignal): Promise<{ spec: unknown; acceptance?: Acceptance }> {
  return postGenerate('/api/generate', text, token, signal, {
    missingLabel: 'E-R 图',
    emptySpecLabel: 'spec',
  })
}

/** POST /api/generate-usecase → { spec } */
export async function generateUseCaseSpec(text: string, token: string, signal?: AbortSignal): Promise<{ spec: unknown; acceptance?: Acceptance; reviewNotes: string[] }> {
  const result = await postGenerate('/api/generate-usecase', text, token, signal, {
    missingLabel: '用例图',
    emptySpecLabel: '用例图 spec',
    replaceErLabel: '用例图',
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
  return postRender('/api/render-usecase', payload, format, ratio, token, style, signal, (message) =>
    message.replace('实体或联系', '参与者或用例').replace('E-R', '用例'),
  )
}

/** POST /api/generate-sequence → { spec } */
export function generateFlowSpec(text: string, token: string, signal?: AbortSignal) {
  return postGenerate('/api/generate-flow', text, token, signal, {
    missingLabel: '流程图', emptySpecLabel: '流程图 spec', replaceErLabel: '流程图',
  })
}

export async function generateSequenceSpec(text: string, token: string, signal?: AbortSignal): Promise<{ spec: unknown; acceptance?: Acceptance }> {
  return postGenerate('/api/generate-sequence', text, token, signal, {
    missingLabel: '时序图',
    emptySpecLabel: '时序图 spec',
    replaceErLabel: '时序图',
  })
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
  return postRender('/api/render-sequence', payload, format, ratio, token, style, signal, (message) =>
    message.replace('实体或联系', '参与者或消息').replace('E-R', '时序'),
  )
}
