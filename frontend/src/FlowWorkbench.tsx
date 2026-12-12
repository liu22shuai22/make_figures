import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { fetchRenderFonts, generateFlowSpec, SAFE_FONT_FALLBACK, type RenderFontOption } from './api'
import { flowDraftKey } from './brandStorage'
import CanvasRatioSelect from './components/CanvasRatioSelect'
import WorkbenchTopbar from './components/WorkbenchTopbar'
import { useLocale } from './LocaleContext'
import { fetchProviders, type ProviderPublic } from './providersApi'
import { CANVAS_RATIOS, DEFAULT_RENDER_STYLE, type CanvasRatio, type DiagramKind, type FlowWorkbenchCommand, type ImageFormat, type RenderStyle } from './types'

import { layoutFlowFixed, textWidth, type FlowLayout, type FlowPositions } from './flowLayout'
import { asFlowSpec, type FlowSpec, type FlowNode, type FlowEdge, type NodeKind } from './flowSpec'

const FLOW_LIMITS = { nodes: 32, edges: 64, label: 24, title: 80, describe: 4000 } as const

const NODE_KIND_LABELS_ZH: Record<NodeKind, string> = {
  start: '开始',
  process: '处理',
  decision: '判断',
  end: '结束',
}

const NODE_KIND_LABELS_EN: Record<NodeKind, string> = {
  start: 'Start',
  process: 'Process',
  decision: 'Decision',
  end: 'End',
}

const FONT_CSS: Record<string, string> = {
  simsun: 'SimSun, Songti SC, serif',
  simhei: 'SimHei, Heiti SC, sans-serif',
  msyh: 'Microsoft YaHei, PingFang SC, sans-serif',
  simkai: 'KaiTi, Kaiti SC, serif',
  simfang: 'FangSong, STFangsong, serif',
}

const EMPTY_FLOW: FlowSpec = { title: '', nodes: [], edges: [] }

const SAMPLE_FLOW: FlowSpec = {
  title: '请假审批',
  nodes: [
    { id: 'n1', type: 'start', label: '开始' },
    { id: 'n2', type: 'process', label: '提交申请' },
    { id: 'n3', type: 'decision', label: '审批通过？' },
    { id: 'n4', type: 'process', label: '归档备案' },
    { id: 'n5', type: 'process', label: '修改后重提' },
    { id: 'n6', type: 'end', label: '结束' },
  ],
  edges: [
    { from: 'n1', to: 'n2', label: '' },
    { from: 'n2', to: 'n3', label: '' },
    { from: 'n3', to: 'n4', label: '是' },
    { from: 'n3', to: 'n5', label: '否' },
    { from: 'n5', to: 'n3', label: '' },
    { from: 'n4', to: 'n6', label: '' },
  ],
}

const SAMPLE_DESCRIBE =
  '员工提交请假申请后进入审批；审批通过则归档备案并结束，驳回则修改后重新提交再走审批。'

function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
}

function isEmptyFlow(flow: FlowSpec) {
  return flow.nodes.length === 0 && !flow.title.trim()
}

function readFlowDraft(username: string | null) {
  if (!username) return null
  try {
    const raw = localStorage.getItem(flowDraftKey(username))
    if (!raw) return null
    const saved = JSON.parse(raw)
    const spec = asFlowSpec(saved.spec)
    if (saved.version !== 1 || !spec || typeof saved.describe !== 'string') return null
    if (spec.nodes.length > FLOW_LIMITS.nodes || spec.edges.length > FLOW_LIMITS.edges) return null
    if (!spec.nodes.every(node => node && typeof node.id === 'string' &&
      typeof node.label === 'string' && ['start', 'end', 'process', 'decision'].includes(node.type))) return null
    if (!spec.edges.every(edge => edge && typeof edge.from === 'string' &&
      typeof edge.to === 'string' && typeof edge.label === 'string')) return null
    const style = saved.renderStyle
    const renderStyle: RenderStyle = {
      font: style && Object.prototype.hasOwnProperty.call(FONT_CSS, style.font) ? style.font : DEFAULT_RENDER_STYLE.font,
      fontSize: style && [9, 10.5, 12, 14, 16, 18].includes(style.fontSize) ? style.fontSize : DEFAULT_RENDER_STYLE.fontSize,
      lineWidth: style && [0.25, 0.5, 0.75, 1, 1.5, 2].includes(style.lineWidth) ? style.lineWidth : DEFAULT_RENDER_STYLE.lineWidth,
    }
    const ratio: CanvasRatio = CANVAS_RATIOS.includes(saved.ratio) ? saved.ratio : 'auto'
    const format: ImageFormat = saved.format === 'svg' ? 'svg' : 'png'
    const positionsById = parseFlowPositions(saved.positionsById, spec)
    return { spec, describe: saved.describe.slice(0, FLOW_LIMITS.describe) as string, renderStyle, ratio, format, positionsById }
  } catch {
    return null
  }
}

function parseFlowPositions(raw: unknown, spec: FlowSpec): FlowPositions | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const entries: FlowPositions = {}
  for (const node of spec.nodes) {
    const point = (raw as Record<string, unknown>)[node.id]
    if (!point || typeof point !== 'object' || Array.isArray(point)) return undefined
    const x = (point as { x?: unknown }).x, y = (point as { y?: unknown }).y
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return undefined
    entries[node.id] = { x, y }
  }
  return Object.keys(entries).length === spec.nodes.length ? entries : undefined
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function FlowDiagram({
  flow,
  svgRef,
  style,
  ratio,
  onLayoutPending,
  positionsById,
  onPositionsChange,
  adjusting,
}: {
  flow: FlowSpec
  svgRef: RefObject<SVGSVGElement>
  style: RenderStyle
  ratio: CanvasRatio
  onLayoutPending: (pending: boolean) => void
  positionsById?: FlowPositions
  onPositionsChange: (positions: FlowPositions) => void
  adjusting: boolean
}) {
  type DragState = { id: string; originX: number; originY: number; pointerId: number; grabX: number; grabY: number }
  const [result, setResult] = useState<{ layout: FlowLayout; nodes: FlowNode[]; edges: FlowEdge[]; fontSize: number; positionsKey: string }>()
  const [layoutError, setLayoutError] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 })
  const dragRef = useRef<DragState | null>(null)
  const skipWorkerRef = useRef(false)
  const positionsKey = positionsById ? JSON.stringify(positionsById) : ''
  const ready = result?.nodes === flow.nodes && result?.edges === flow.edges
    && result?.fontSize === style.fontSize && result?.positionsKey === positionsKey

  useEffect(() => {
    if (skipWorkerRef.current) {
      skipWorkerRef.current = false
      onLayoutPending(false)
      return
    }
    onLayoutPending(true)
    setLayoutError(false)
    const worker = new Worker(new URL('./flowLayout.worker.ts', import.meta.url), { type: 'module' })
    let active = true
    worker.onmessage = (event: MessageEvent<FlowLayout>) => {
      if (!active) return
      setResult({ layout: event.data, nodes: flow.nodes, edges: flow.edges, fontSize: style.fontSize, positionsKey })
      onLayoutPending(false)
      worker.terminate()
    }
    worker.onerror = () => {
      if (active) {
        setLayoutError(true)
        onLayoutPending(false)
      }
      worker.terminate()
    }
    worker.postMessage({
      spec: { title: flow.title, nodes: flow.nodes, edges: flow.edges },
      fontSize: style.fontSize,
      positions: positionsById,
    })
    return () => { active = false; worker.terminate() }
  }, [flow.nodes, flow.edges, flow.title, style.fontSize, onLayoutPending, positionsById, positionsKey])

  const layout = result?.layout ?? { nodes: [], edges: [], bounds: { xmin: -80, ymin: 0, width: 160, height: 80 } }
  const strokeWidth = style.lineWidth * 96 / 72
  let { xmin, ymin, width, height } = layout.bounds
  const titleWidth = textWidth(flow.title, style.fontSize + 4) + 64
  if (titleWidth > width) {
    xmin -= (titleWidth - width) / 2
    width = titleWidth
  }
  if (ratio !== 'auto') {
    const [horizontal, vertical] = ratio.split(':').map(Number)
    const targetRatio = horizontal / vertical
    const naturalWidth = width
    const naturalHeight = height
    width = Math.max(naturalWidth, naturalHeight * targetRatio)
    height = Math.max(naturalHeight, naturalWidth / targetRatio)
    xmin -= (width - naturalWidth) / 2
    ymin -= (height - naturalHeight) / 2
  }
  const fontFamily = FONT_CSS[style.font] || FONT_CSS.simsun

  function clientToSvg(event: ReactPointerEvent<SVGGElement>) {
    const svg = svgRef.current
    if (!svg) return null
    const point = svg.createSVGPoint()
    point.x = event.clientX
    point.y = event.clientY
    const matrix = svg.getScreenCTM()
    if (!matrix) return null
    return point.matrixTransform(matrix.inverse())
  }

  function beginNodeDrag(event: ReactPointerEvent<SVGGElement>, nodeId: string, nodeX: number, nodeY: number) {
    if (!adjusting || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const point = clientToSvg(event)
    if (!point) return
    dragRef.current = {
      id: nodeId,
      originX: nodeX,
      originY: nodeY,
      pointerId: event.pointerId,
      grabX: point.x - nodeX,
      grabY: point.y - nodeY,
    }
    setDragId(nodeId)
    setDragOffset({ x: 0, y: 0 })
  }

  function onNodePointerMove(event: ReactPointerEvent<SVGGElement>) {
    const active = dragRef.current
    if (!active || active.pointerId !== event.pointerId) return
    const point = clientToSvg(event)
    if (!point) return
    setDragOffset({ x: point.x - active.grabX - active.originX, y: point.y - active.grabY - active.originY })
  }

  function onNodePointerUp(event: ReactPointerEvent<SVGGElement>) {
    const active = dragRef.current
    if (!active || active.pointerId !== event.pointerId) return
    const point = clientToSvg(event)
    dragRef.current = null
    setDragId(null)
    setDragOffset({ x: 0, y: 0 })
    if (!point || !result?.layout) return
    const nextX = point.x - active.grabX
    const nextY = point.y - active.grabY
    if (Math.hypot(nextX - active.originX, nextY - active.originY) < 2) return
    const base: FlowPositions = Object.fromEntries(result.layout.nodes.map(node => [node.id, { x: node.x, y: node.y }]))
    base[active.id] = { x: nextX, y: nextY }
    const nextLayout = layoutFlowFixed(flow, style.fontSize, base)
    skipWorkerRef.current = true
    setResult({ layout: nextLayout, nodes: flow.nodes, edges: flow.edges, fontSize: style.fontSize, positionsKey: JSON.stringify(base) })
    onPositionsChange(base)
  }

  return (
    <>
      {!ready && <p role="status">{layoutError ? '排版失败，请修改草稿后重试。' : '正在排版…'}</p>}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        ref={svgRef}
        data-layout-ready={ready ? 'true' : 'false'}
        className="preview-image flow-preview-svg"
        style={{ maxHeight: 'none' }}
        width={width}
        height={height}
        viewBox={`${xmin} ${ymin} ${width} ${height}`}
        fontFamily={fontFamily}
        data-testid="flow-preview-svg"
      >
        <rect x={xmin} y={ymin} width={width} height={height} fill="#fff" />
        <title>{flow.title}</title>
        <defs>
          <marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto">
            <path d="M0 0L10 5L0 10Z" fill="currentColor" />
          </marker>
        </defs>
        {flow.title ? (
          <text x={layout.bounds.xmin + layout.bounds.width / 2} y="28" textAnchor="middle" fontSize={style.fontSize + 4}>
            {flow.title}
          </text>
        ) : null}
        {layout.edges.map(edge => (
          <path key={edge.index} d={edge.points.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${point.y}`).join(' ')}
            fill="none" stroke="currentColor" strokeWidth={strokeWidth} markerEnd="url(#flow-arrow)" />
        ))}
        {layout.nodes.map(node => {
          const data = flow.nodes.find(item => item.id === node.id)
          if (!data) return null
          const dragging = dragId === node.id
          const x = dragging ? node.x + dragOffset.x : node.x
          const y = dragging ? node.y + dragOffset.y : node.y
          return (
            <g
              key={node.id}
              transform={`translate(${x} ${y})`}
              style={{ cursor: adjusting ? (dragging ? 'grabbing' : 'grab') : undefined }}
              onPointerDown={(event) => beginNodeDrag(event, node.id, node.x, node.y)}
              onPointerMove={onNodePointerMove}
              onPointerUp={onNodePointerUp}
              onPointerCancel={onNodePointerUp}
              data-testid={`flow-node-${node.id}`}
            >
              {data.type === 'decision' ? (
                <polygon points={`0,${-node.height / 2} ${node.width / 2},0 0,${node.height / 2} ${-node.width / 2},0`}
                  fill="#fff" stroke="currentColor" strokeWidth={strokeWidth} />
              ) : (
                <rect x={-node.width / 2} y={-node.height / 2} width={node.width} height={node.height}
                  rx={data.type === 'process' ? 2 : node.height / 2} fill="#fff" stroke="currentColor" strokeWidth={strokeWidth} />
              )}
              <text textAnchor="middle" dominantBaseline="central" fontSize={style.fontSize}>{data.label}</text>
            </g>
          )
        })}
        {layout.edges.filter(edge => edge.label && flow.edges[edge.index]).map(edge => {
          const label = edge.label!
          return (
            <g key={edge.index}>
              <rect x={label.x - label.width / 2} y={label.y - label.height / 2} width={label.width} height={label.height} fill="#fff" />
              <text x={label.x} y={label.y} textAnchor="middle" dominantBaseline="central" fontSize={style.fontSize}>{flow.edges[edge.index].label}</text>
            </g>
          )
        })}
      </svg>
    </>
  )
}

interface FlowWorkbenchProps {
  token?: string
  username?: string | null
  command?: FlowWorkbenchCommand | null
  onKind: (kind: DiagramKind) => void
  onHome: () => void
  onLogin: () => void
  onChannel: () => void
  onUsage: () => void
  onPapers?: () => void
}

export default function FlowWorkbench({
  token,
  username = null,
  command = null,
  onKind,
  onHome,
  onLogin,
  onChannel,
  onUsage,
  onPapers,
}: FlowWorkbenchProps) {
  const { locale, app: t } = useLocale()
  const kindLabels = locale === 'zh' ? NODE_KIND_LABELS_ZH : NODE_KIND_LABELS_EN
  const [savedDraft] = useState(() => readFlowDraft(username))
  const [flow, setFlow] = useState<FlowSpec>(() => savedDraft?.spec ?? EMPTY_FLOW)
  const [describe, setDescribe] = useState(() => savedDraft?.describe ?? '')
  const [manualOpen, setManualOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [layoutPending, setLayoutPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ title: string; items?: string[] } | null>(null)
  const [ratio, setRatio] = useState<CanvasRatio>(() => savedDraft?.ratio ?? 'auto')
  const [format, setFormat] = useState<ImageFormat>(() => savedDraft?.format ?? 'png')
  const [renderStyle, setRenderStyle] = useState<RenderStyle>(() => savedDraft?.renderStyle ?? DEFAULT_RENDER_STYLE)
  const [fontOptions, setFontOptions] = useState<RenderFontOption[]>(SAFE_FONT_FALLBACK)
  const [activeChannel, setActiveChannel] = useState<ProviderPublic | null>(null)
  const [positionsById, setPositionsById] = useState<FlowPositions | undefined>(() => savedDraft?.positionsById)
  const [adjusting, setAdjusting] = useState(false)
  const svgRef = useRef<SVGSVGElement>(null!)
  const fileInput = useRef<HTMLInputElement>(null!)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!username) return
    try {
      localStorage.setItem(flowDraftKey(username), JSON.stringify({
        version: 1, spec: flow, describe, renderStyle, ratio, format,
        ...(positionsById ? { positionsById } : {}),
      }))
    } catch {
      setError(locale === 'zh' ? '本地草稿保存失败，请导出 JSON 备份。' : 'Could not save the draft locally. Export JSON as a backup.')
    }
  }, [username, flow, describe, renderStyle, ratio, format, positionsById, locale])
  const emptyDraft = isEmptyFlow(flow)
  const cold = emptyDraft && !manualOpen
  const loggedIn = Boolean(token)
  const describeLength = Array.from(describe.trim()).length
  const overLimit = describeLength > FLOW_LIMITS.describe

  const countLabel = useMemo(
    () =>
      locale === 'zh'
        ? `${flow.nodes.length} 节点 · ${flow.edges.length} 连线`
        : `${flow.nodes.length} nodes · ${flow.edges.length} links`,
    [flow.edges.length, flow.nodes.length, locale],
  )

  const refreshActiveChannel = useCallback(async () => {
    if (!token) {
      setActiveChannel(null)
      return
    }
    try {
      const payload = await fetchProviders(token)
      setActiveChannel(
        payload.providers.find((item) => item.id === payload.active_id) || payload.providers[0] || null,
      )
    } catch {
      /* ignore */
    }
  }, [token])

  useEffect(() => {
    void refreshActiveChannel()
  }, [refreshActiveChannel])

  useEffect(() => {
    const controller = new AbortController()
    void fetchRenderFonts(controller.signal).then((fonts) => {
      if (controller.signal.aborted) return
      setFontOptions(fonts)
      setRenderStyle((current) =>
        fonts.some((item) => item.id === current.font)
          ? current
          : { ...current, font: fonts[0]?.id || DEFAULT_RENDER_STYLE.font },
      )
    })
    return () => controller.abort()
  }, [])

  useEffect(() => () => abortRef.current?.abort(), [])

  const flowRef = useRef(flow)
  flowRef.current = flow
  const countLabelRef = useRef(countLabel)
  countLabelRef.current = countLabel

  const confirmReplaceFlow = (messageZh: string, messageEn: string) => {
    if (isEmptyFlow(flowRef.current)) return true
    return window.confirm(locale === 'zh' ? messageZh : messageEn)
  }

  useEffect(() => {
    if (!command) return
    if (command.type === 'sample') {
      const ok = confirmReplaceFlow(
        `用请假审批样例替换当前草稿？当前草稿有 ${countLabelRef.current}，替换后无法撤销。`,
        `Replace the current draft with the leave-approval sample? Current draft has ${countLabelRef.current}.`,
      )
      if (!ok) return
      setFlow(SAMPLE_FLOW)
      setDescribe(SAMPLE_DESCRIBE)
      setPositionsById(undefined)
      setAdjusting(false)
      setManualOpen(true)
      setError(null)
      setNotice({
        title: locale === 'zh' ? '已载入请假审批样例' : 'Leave-approval sample loaded',
        items: [
          locale === 'zh'
            ? `${SAMPLE_FLOW.nodes.length} 个节点、${SAMPLE_FLOW.edges.length} 条连线`
            : `${SAMPLE_FLOW.nodes.length} nodes, ${SAMPLE_FLOW.edges.length} links`,
        ],
      })
      return
    }
    if (command.type === 'describe' && typeof command.text === 'string') {
      setDescribe(command.text.slice(0, FLOW_LIMITS.describe))
      setManualOpen(false)
      setError(null)
      setNotice(null)
    }
  }, [command, locale])

  const starters = [
    {
      id: 'leave',
      label: locale === 'zh' ? '请假审批' : 'Leave approval',
      text: SAMPLE_DESCRIBE,
    },
    {
      id: 'order',
      label: locale === 'zh' ? '下单支付' : 'Order payment',
      text:
        locale === 'zh'
          ? '用户提交订单后选择支付方式；支付成功则通知仓库发货并结束，失败则提示重新支付。'
          : 'User submits an order and chooses payment; on success notify warehouse shipping, otherwise retry payment.',
    },
  ]

  function patchNode(id: string, patch: Partial<FlowNode>) {
    setFlow((current) => ({
      ...current,
      nodes: current.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)),
    }))
  }

  function removeNode(id: string) {
    setFlow((current) => ({
      ...current,
      nodes: current.nodes.filter((node) => node.id !== id),
      edges: current.edges.filter((edge) => edge.from !== id && edge.to !== id),
    }))
  }

  function patchEdge(index: number, patch: Partial<FlowEdge>) {
    setFlow((current) => ({
      ...current,
      edges: current.edges.map((edge, edgeIndex) => (edgeIndex === index ? { ...edge, ...patch } : edge)),
    }))
  }

  function loadSample() {
    if (!confirmReplaceFlow(
      `用请假审批样例替换当前草稿？当前草稿有 ${countLabel}，替换后无法撤销。`,
      `Replace the current draft with the leave-approval sample? Current draft has ${countLabel}.`,
    )) return
    setFlow(SAMPLE_FLOW)
    setDescribe(SAMPLE_DESCRIBE)
    setPositionsById(undefined)
    setAdjusting(false)
    setManualOpen(true)
    setError(null)
    setNotice({
      title: locale === 'zh' ? '已载入请假审批样例' : 'Leave-approval sample loaded',
      items: [countSampleHint(SAMPLE_FLOW)],
    })
  }

  function countSampleHint(spec: FlowSpec) {
    return locale === 'zh'
      ? `${spec.nodes.length} 个节点、${spec.edges.length} 条连线`
      : `${spec.nodes.length} nodes, ${spec.edges.length} links`
  }

  function handleExport() {
    const payload = {
      kind: 'flow',
      title: flow.title,
      nodes: flow.nodes,
      edges: flow.edges,
    }
    const name = (flow.title.trim() || (locale === 'zh' ? '流程图' : 'flowchart')).replace(/[\\/:*?"<>|]+/g, '_')
    saveBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `${name}.json`)
    setNotice({ title: locale === 'zh' ? `已导出 ${name}.json` : `Exported ${name}.json` })
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as unknown
      const object = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
      const incoming = asFlowSpec(object)
      if (!incoming) throw new Error(locale === 'zh' ? '流程图规格无法使用。' : 'Flowchart spec is invalid.')
      const ok = confirmReplaceFlow(
        `用导入的 JSON 替换当前草稿？当前草稿有 ${countLabel}，替换后无法撤销。`,
        `Replace the current draft with the imported JSON? Current draft has ${countLabel}.`,
      )
      if (!ok) return
      setFlow(incoming)
      setPositionsById(undefined)
      setAdjusting(false)
      setManualOpen(true)
      setError(null)
      setNotice({
        title: locale === 'zh' ? `已导入 ${file.name}` : `Imported ${file.name}`,
        items: [countSampleHint(incoming)],
      })
    } catch (caught) {
      setError(String(caught instanceof Error ? caught.message : caught))
    }
  }

  async function handleGenerate() {
    if (!token || busy || !describe.trim() || overLimit) {
      if (!token) onLogin()
      return
    }
    const ok = confirmReplaceFlow(
      `新流程图生成后将替换当前草稿（${countLabel}）。要继续生成吗？`,
      `Replace the current draft (${countLabel}) with a newly generated flowchart?`,
    )
    if (!ok) return
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await generateFlowSpec(describe, token, controller.signal)
      if (controller.signal.aborted) return
      const spec = asFlowSpec(result.spec)
      if (!spec) throw new Error(locale === 'zh' ? '返回的流程图规格无效' : 'Invalid flowchart spec')
      setFlow(spec)
      setPositionsById(undefined)
      setAdjusting(false)
      setManualOpen(true)
      setNotice({
        title: locale === 'zh' ? '流程图规格已生成' : 'Flowchart spec generated',
        items: [countSampleHint(spec)],
      })
    } catch (caught) {
      if (!controller.signal.aborted) setError(String(caught instanceof Error ? caught.message : caught))
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setBusy(false)
      }
    }
  }

  async function download(target: ImageFormat = format) {
    if (!svgRef.current || emptyDraft || svgRef.current.dataset.layoutReady !== 'true') return
    const name = (flow.title.trim() || (locale === 'zh' ? '流程图' : 'flowchart')).replace(/[\\/:*?"<>|]+/g, '_')
    const blob = new Blob([new XMLSerializer().serializeToString(svgRef.current)], {
      type: 'image/svg+xml;charset=utf-8',
    })
    if (target === 'svg') {
      saveBlob(blob, `${name}.svg`)
      return
    }
    const url = URL.createObjectURL(blob)
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      const canvas = document.createElement('canvas')
      const scale = Math.min(2, 8192 / Math.max(image.width, image.height, 1))
      canvas.width = Math.max(1, Math.round(image.width * scale))
      canvas.height = Math.max(1, Math.round(image.height * scale))
      const context = canvas.getContext('2d')
      if (!context) throw new Error('canvas')
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      await new Promise<void>((resolve, reject) => {
        canvas.toBlob((png) => {
          if (!png) {
            reject(new Error('png'))
            return
          }
          saveBlob(png, `${name}.png`)
          resolve()
        }, 'image/png')
      })
    } catch {
      setError(locale === 'zh' ? 'PNG 导出失败' : 'PNG export failed')
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  return (
    <div className="app" data-testid="flow-workbench">
      <WorkbenchTopbar
        diagramKind="flow"
        generating={busy}
        loading={false}
        emptyDraft={emptyDraft}
        blocked={false}
        showRender={false}
        activeChannel={activeChannel}
        username={username}
        fileInput={fileInput}
        onFlow={() => {}}
        onHome={onHome}
        onDiagramKindChange={onKind}
        onFileChange={(event) => void handleFileChange(event)}
        onStopGeneration={() => abortRef.current?.abort()}
        onOpenApiPlatform={onChannel}
        onUsage={onUsage}
        onLogin={onLogin}
        onPapers={onPapers}
      />

      <main className="workspace">
        <div className="messages">
          {error ? (
            <div className="banner banner-error" role="alert" data-testid="error-banner">
              <div className="banner-body">
                <strong>{locale === 'zh' ? '生成没有完成' : 'Generation failed'}</strong>
                <p className="banner-text">{error}</p>
              </div>
              <button type="button" className="icon-btn" onClick={() => setError(null)} aria-label={t.closeError}>
                ×
              </button>
            </div>
          ) : null}
          {notice ? (
            <div className="banner banner-info" data-testid="notice-banner">
              <div className="banner-body">
                <strong>{notice.title}</strong>
                {notice.items && notice.items.length > 0 ? (
                  <ul className="banner-list">
                    {notice.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <button type="button" className="icon-btn" onClick={() => setNotice(null)} aria-label={t.closeNotice}>
                ×
              </button>
            </div>
          ) : null}
        </div>

        <div className="columns">
          <section className={`panel editor${cold ? ' is-cold' : ''}`}>
            <div className="panel-head">
              <h2>{cold ? t.panelStart : t.panelSpec}</h2>
              {!cold && <span className="muted">{countLabel}</span>}
              <div className="panel-tools">
                <button type="button" className="link-btn" onClick={() => fileInput.current?.click()} data-testid="import-json">
                  {t.importJson}
                </button>
                {!cold && (
                  <>
                    <span className="tool-sep" aria-hidden="true">
                      |
                    </span>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={handleExport}
                      disabled={emptyDraft}
                      data-testid="export-json"
                    >
                      {t.exportJson}
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="panel-body">
              <section className={`describe${busy ? ' is-busy' : ''}`} aria-labelledby="flow-describe-title" aria-busy={busy}>
                <div className="describe-head">
                  <h3 id="flow-describe-title">{locale === 'zh' ? '描述业务流程' : 'Describe the process'}</h3>
                  {busy ? (
                    <span className="describe-status" data-testid="describe-status">
                      <span className="spinner spinner-sm spinner-accent" aria-hidden="true" />
                      <span>
                        <strong>{t.describe.phaseGen}</strong>
                      </span>
                    </span>
                  ) : !loggedIn ? (
                    <button type="button" className="describe-login" onClick={onLogin} data-testid="describe-login">
                      {t.describe.notLogged}
                    </button>
                  ) : activeChannel ? (
                    <button type="button" className="describe-channel" onClick={onChannel}>
                      {activeChannel.ready
                        ? t.channelGenReady(activeChannel.name)
                        : t.channelGenWarn(activeChannel.name)}
                    </button>
                  ) : null}
                </div>

                <textarea
                  className="textarea"
                  rows={5}
                  value={describe}
                  maxLength={FLOW_LIMITS.describe}
                  placeholder={
                    locale === 'zh'
                      ? '例如：员工提交申请，审批通过后归档，驳回后修改并重新提交。'
                      : 'e.g. Employee submits a request; approve to archive, reject to revise and resubmit.'
                  }
                  onChange={(event) => setDescribe(event.target.value)}
                  disabled={busy}
                  data-testid="describe-input"
                />

                {cold && !describe.trim() && (
                  <div className="describe-starters">
                    <span>{t.describe.tryExample}</span>
                    {starters.map((starter) => (
                      <button
                        key={starter.id}
                        type="button"
                        className="starter"
                        onClick={() => setDescribe(starter.text)}
                        data-testid={`starter-${starter.id}`}
                      >
                        {starter.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="starter starter-sample"
                      onClick={loadSample}
                      disabled={busy}
                      data-testid="load-sample"
                    >
                      {locale === 'zh' ? '请假审批样例' : 'Leave sample'}
                    </button>
                  </div>
                )}

                <div className="describe-foot">
                  <span className={`counter${overLimit ? ' is-over' : ''}`} data-testid="describe-counter">
                    {describeLength} / {FLOW_LIMITS.describe} {t.describe.chars}
                  </span>
                  <CanvasRatioSelect ratio={ratio} onChange={setRatio} disabled={busy} />
                  <button
                    type="button"
                    className={busy ? 'btn btn-primary is-busy' : emptyDraft ? 'btn btn-primary' : 'btn btn-generate'}
                    onClick={() => void handleGenerate()}
                    disabled={busy || !describe.trim() || overLimit}
                    data-testid="generate"
                    aria-busy={busy}
                    title={
                      !loggedIn
                        ? t.describe.loginToGen
                        : emptyDraft
                          ? locale === 'zh'
                            ? '生成流程图规格'
                            : 'Generate flowchart spec'
                          : locale === 'zh'
                            ? '用新描述替换当前草稿'
                            : 'Replace draft with a new description'
                    }
                  >
                    {busy ? (
                      <>
                        <span className="spinner spinner-sm" aria-hidden="true" />
                        {t.busyGenerateEllipsis}
                      </>
                    ) : !loggedIn ? (
                      t.describe.loginThenGen
                    ) : emptyDraft ? (
                      locale === 'zh' ? (
                        '生成流程图'
                      ) : (
                        'Generate flowchart'
                      )
                    ) : locale === 'zh' ? (
                      '重新生成流程图'
                    ) : (
                      'Regenerate flowchart'
                    )}
                  </button>
                </div>
              </section>

              {cold ? (
                <div className="cold-manual">
                  <button type="button" className="link-btn" onClick={() => setManualOpen(true)} data-testid="open-manual-edit">
                    {locale === 'zh' ? '或手动添加节点 / 连线' : 'Or add nodes / links manually'}
                  </button>
                </div>
              ) : (
                <div className="spec-band">
                  <label className="field spec-title-field">
                    <span className="field-label">{t.titleField}</span>
                    <input
                      className="input"
                      value={flow.title}
                      maxLength={FLOW_LIMITS.title}
                      placeholder={locale === 'zh' ? '如：请假审批' : 'e.g. Leave approval'}
                      onChange={(event) => setFlow((current) => ({ ...current, title: event.target.value }))}
                      data-testid="flow-title-input"
                    />
                  </label>

                  <div className="section-head">
                    <h3>
                      {locale === 'zh' ? '节点' : 'Nodes'} <span className="count">{flow.nodes.length}</span>
                    </h3>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={flow.nodes.length >= FLOW_LIMITS.nodes || busy}
                      onClick={() =>
                        setFlow((current) => ({
                          ...current,
                          nodes: [
                            ...current.nodes,
                            {
                              id: uid('node'),
                              label: locale === 'zh' ? '新步骤' : 'New step',
                              type: 'process',
                            },
                          ],
                        }))
                      }
                      data-testid="add-flow-node"
                    >
                      {locale === 'zh' ? '+ 添加节点' : '+ Add node'}
                    </button>
                  </div>

                  {flow.nodes.length === 0 ? (
                    <p className="hint spec-empty">
                      {locale === 'zh' ? '添加节点，或载入请假审批样例。' : 'Add nodes, or load the leave sample.'}
                    </p>
                  ) : (
                    <div className="card-list">
                      {flow.nodes.map((node, index) => (
                        <article key={node.id} className="card" data-testid={`flow-node-${index}`}>
                          <div className="card-head">
                            <span className="card-index">
                              {locale === 'zh' ? `节点 ${index + 1}` : `Node ${index + 1}`}
                            </span>
                            <button
                              type="button"
                              className="icon-btn icon-btn-danger"
                              disabled={busy}
                              onClick={() => removeNode(node.id)}
                              aria-label={
                                locale === 'zh'
                                  ? `删除节点 ${node.label || index + 1}`
                                  : `Delete node ${node.label || index + 1}`
                              }
                            >
                              ×
                            </button>
                          </div>
                          <div className="card-row">
                            <label className="field">
                              <span className="field-label">{locale === 'zh' ? '类型' : 'Type'}</span>
                              <select
                                className="input"
                                value={node.type}
                                disabled={busy}
                                onChange={(event) => patchNode(node.id, { type: event.target.value as NodeKind })}
                              >
                                {(Object.keys(kindLabels) as NodeKind[]).map((kind) => (
                                  <option key={kind} value={kind}>
                                    {kindLabels[kind]}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="field grow">
                              <span className="field-label">{locale === 'zh' ? '名称' : 'Label'}</span>
                              <input
                                className="input"
                                value={node.label}
                                maxLength={FLOW_LIMITS.label}
                                disabled={busy}
                                onChange={(event) => patchNode(node.id, { label: event.target.value })}
                              />
                            </label>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}

                  <div className="section-head">
                    <h3>
                      {locale === 'zh' ? '连线' : 'Links'} <span className="count">{flow.edges.length}</span>
                    </h3>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={flow.nodes.length < 2 || flow.edges.length >= FLOW_LIMITS.edges || busy}
                      onClick={() =>
                        setFlow((current) => ({
                          ...current,
                          edges: [
                            ...current.edges,
                            { from: current.nodes[0].id, to: current.nodes[1].id, label: '' },
                          ],
                        }))
                      }
                      data-testid="add-flow-edge"
                    >
                      {locale === 'zh' ? '+ 添加连线' : '+ Add link'}
                    </button>
                  </div>

                  {flow.nodes.length < 2 ? (
                    <p className="hint spec-empty">
                      {locale === 'zh' ? '至少需要 2 个节点才能连线。' : 'Need at least 2 nodes to add links.'}
                    </p>
                  ) : flow.edges.length === 0 ? (
                    <p className="hint spec-empty">
                      {locale === 'zh' ? '把节点按业务顺序连起来。' : 'Connect nodes in process order.'}
                    </p>
                  ) : (
                    <div className="card-list">
                      {flow.edges.map((edge, index) => (
                        <article key={`${edge.from}-${edge.to}-${index}`} className="card" data-testid={`flow-edge-${index}`}>
                          <div className="card-head">
                            <span className="card-index">
                              {locale === 'zh' ? `连线 ${index + 1}` : `Link ${index + 1}`}
                            </span>
                            <button
                              type="button"
                              className="icon-btn icon-btn-danger"
                              disabled={busy}
                              onClick={() =>
                                setFlow((current) => ({
                                  ...current,
                                  edges: current.edges.filter((_, edgeIndex) => edgeIndex !== index),
                                }))
                              }
                              aria-label={locale === 'zh' ? `删除连线 ${index + 1}` : `Delete link ${index + 1}`}
                            >
                              ×
                            </button>
                          </div>
                          <div className="card-row">
                            <label className="field">
                              <span className="field-label">{locale === 'zh' ? '起点' : 'From'}</span>
                              <select
                                className="input"
                                value={edge.from}
                                disabled={busy}
                                onChange={(event) => patchEdge(index, { from: event.target.value })}
                              >
                                {flow.nodes.map((node) => (
                                  <option key={node.id} value={node.id}>
                                    {node.label.trim() || node.id}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="field">
                              <span className="field-label">{locale === 'zh' ? '终点' : 'To'}</span>
                              <select
                                className="input"
                                value={edge.to}
                                disabled={busy}
                                onChange={(event) => patchEdge(index, { to: event.target.value })}
                              >
                                {flow.nodes.map((node) => (
                                  <option key={node.id} value={node.id}>
                                    {node.label.trim() || node.id}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="field grow">
                              <span className="field-label">{locale === 'zh' ? '条件' : 'Guard'}</span>
                              <input
                                className="input"
                                value={edge.label}
                                maxLength={16}
                                placeholder={locale === 'zh' ? '如：是 / 否' : 'e.g. yes / no'}
                                disabled={busy}
                                onChange={(event) => patchEdge(index, { label: event.target.value })}
                              />
                            </label>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}

                  <p className="foot-note muted">
                    {locale === 'zh'
                      ? `上限：节点 ${FLOW_LIMITS.nodes} · 连线 ${FLOW_LIMITS.edges} · 名称 ${FLOW_LIMITS.label} 字`
                      : `Limits: ${FLOW_LIMITS.nodes} nodes · ${FLOW_LIMITS.edges} links · ${FLOW_LIMITS.label}-char labels`}
                  </p>
                </div>
              )}
            </div>
          </section>

          <section className="panel preview" id="preview-panel">
            <div className="foot-settings" style={{ padding: '10px 14px' }}>
              <label className="canvas-ratio">
                {locale === 'zh' ? '字体' : 'Font'}
                <select
                  value={renderStyle.font}
                  disabled={busy || fontOptions.length === 0}
                  onChange={(event) =>
                    setRenderStyle((current) => ({ ...current, font: event.target.value as RenderStyle['font'] }))
                  }
                >
                  {fontOptions.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="canvas-ratio">
                {locale === 'zh' ? '字号' : 'Font size'}
                <select
                  value={renderStyle.fontSize}
                  disabled={busy}
                  onChange={(event) =>
                    setRenderStyle((current) => ({ ...current, fontSize: Number(event.target.value) }))
                  }
                >
                  {[
                    [9, '小五 · 9 pt'],
                    [10.5, '五号 · 10.5 pt'],
                    [12, '小四 · 12 pt'],
                    [14, '四号 · 14 pt'],
                    [16, '三号 · 16 pt'],
                    [18, '小三 · 18 pt'],
                  ].map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="canvas-ratio">
                {locale === 'zh' ? '线宽' : 'Line width'}
                <select
                  value={renderStyle.lineWidth}
                  disabled={busy}
                  onChange={(event) =>
                    setRenderStyle((current) => ({ ...current, lineWidth: Number(event.target.value) }))
                  }
                >
                  {[0.25, 0.5, 0.75, 1, 1.5, 2].map((value) => (
                    <option key={value} value={value}>
                      {value} pt
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="preview-head">
              <div className="tabs" role="tablist" aria-label={locale === 'zh' ? '预览图' : 'Preview tabs'}>
                <button type="button" role="tab" aria-selected className="tab is-active">
                  {locale === 'zh' ? '流程图' : 'Flowchart'}
                </button>
              </div>
              {!emptyDraft ? (
                <div className="preview-tools">
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-pressed={adjusting}
                    disabled={busy}
                    title={locale === 'zh' ? '拖动节点微调位置；松手后重连线' : 'Drag nodes to adjust; edges reroute on release'}
                    onClick={() => setAdjusting((current) => !current)}
                    data-testid="flow-adjust-toggle"
                  >
                    {adjusting ? t.preview.endAdjust : t.preview.startAdjust}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy || !positionsById}
                    onClick={() => {
                      setPositionsById(undefined)
                      setAdjusting(false)
                    }}
                    data-testid="flow-reset-layout"
                  >
                    {t.preview.resetLayout}
                  </button>
                </div>
              ) : null}
            </div>

            {adjusting && !emptyDraft ? (
              <p className="layout-hint" data-testid="flow-adjust-hint">
                {locale === 'zh'
                  ? '可拖动节点。松手后保留坐标并重算正交连线；点「恢复自动排版」可回到自动分层。'
                  : 'Drag nodes. On release, positions stay and orthogonal edges reroute. Use “Reset auto layout” to restore automatic layering.'}
              </p>
            ) : null}

            <div className={`stage${emptyDraft ? ' is-empty' : ''}${busy ? ' is-busy' : ''}`} aria-busy={busy}>
              {emptyDraft ? (
                <div className={`empty${cold ? ' is-cold' : ''}`} data-testid="preview-empty">
                  <svg className="empty-sketch" viewBox="0 0 360 132" aria-hidden="true">
                    <rect x="130" y="8" width="100" height="28" rx="14" />
                    <text x="180" y="22">
                      {locale === 'zh' ? '开始' : 'Start'}
                    </text>
                    <line className="sketch-line" x1="180" y1="36" x2="180" y2="52" />
                    <rect x="120" y="52" width="120" height="28" rx="2" />
                    <text x="180" y="66">
                      {locale === 'zh' ? '处理' : 'Process'}
                    </text>
                    <line className="sketch-line" x1="180" y1="80" x2="180" y2="96" />
                    <polygon points="180,96 210,112 180,128 150,112" />
                    <text x="180" y="114">
                      {locale === 'zh' ? '判断' : 'If'}
                    </text>
                  </svg>
                  <p className="empty-title">{cold ? t.preview.emptyStart : t.preview.emptyNone}</p>
                  {cold ? (
                    <>
                      <p className="hint">
                        {locale === 'zh'
                          ? '在左侧写一段业务流程，或先载入请假审批样例。'
                          : 'Describe a process on the left, or load the leave sample.'}
                      </p>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={loadSample}
                        disabled={busy}
                        data-testid="preview-load-sample"
                      >
                        {locale === 'zh' ? '载入请假审批样例' : 'Load leave sample'}
                      </button>
                    </>
                  ) : (
                    <p className="hint">
                      {locale === 'zh' ? '规格已就绪，预览会随编辑即时更新。' : 'Spec ready; preview updates as you edit.'}
                    </p>
                  )}
                </div>
              ) : (
                <div className="preview-figure">
                  <FlowDiagram
                    flow={flow}
                    svgRef={svgRef}
                    style={renderStyle}
                    ratio={ratio}
                    onLayoutPending={setLayoutPending}
                    positionsById={positionsById}
                    onPositionsChange={setPositionsById}
                    adjusting={adjusting}
                  />
                </div>
              )}

              {busy && (
                <div className="stage-loading" data-testid="preview-loading" role="status">
                  <div className="stage-loading-card">
                    <span className="spinner" aria-hidden="true" />
                    <div className="stage-loading-copy">
                      <strong>{t.preview.busyGen}</strong>
                      <span>{locale === 'zh' ? '模型正在整理节点与连线…' : 'Model is arranging nodes and links…'}</span>
                    </div>
                    <div className="stage-loading-bar" aria-hidden="true">
                      <i />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {!emptyDraft || !cold ? (
              <div className={`preview-foot${!emptyDraft ? ' has-result' : ' is-pending'}`}>
                <div className="foot-meta">
                  {!emptyDraft ? (
                    <>
                      <code className="file-name">
                        {(flow.title.trim() || (locale === 'zh' ? '流程图' : 'flowchart')) + '.' + format}
                      </code>
                      <span className="muted">
                        {locale === 'zh' ? '本地预览 · 随编辑更新' : 'Local preview · updates live'}
                      </span>
                    </>
                  ) : (
                    <span className="muted">{t.preview.footHint(t.reLayout)}</span>
                  )}
                </div>
                <div className={`foot-actions${!emptyDraft ? '' : ' foot-actions-pending'}`}>
                  <div className="foot-settings" role="group" aria-label={t.preview.exportSettings}>
                    {!emptyDraft ? <span className="foot-label">{t.preview.format}</span> : <span className="foot-label">{t.preview.nextFormat}</span>}
                    <div className="segmented" role="group" aria-label={t.preview.imageFormat}>
                      {(['png', 'svg'] as ImageFormat[]).map((option) => (
                        <button
                          key={option}
                          type="button"
                          className={`seg${format === option ? ' is-active' : ''}`}
                          aria-pressed={format === option}
                          onClick={() => setFormat(option)}
                          disabled={busy}
                          data-testid={`format-${option}`}
                        >
                          {option.toUpperCase()}
                        </button>
                      ))}
                    </div>
                    {!emptyDraft ? <CanvasRatioSelect ratio={ratio} onChange={setRatio} disabled={busy} /> : null}
                  </div>
                  {!emptyDraft ? (
                    <div className="foot-download">
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={busy || layoutPending}
                        onClick={() => void download(format)}
                        data-testid="download-current"
                      >
                        {t.preview.downloadCurrent}
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </section>
        </div>
      </main>
    </div>
  )
}
