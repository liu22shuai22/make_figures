import { FONT_CSS } from './flowFonts'
import { useImperativeHandle, type Ref } from 'react'
import type { CompareReader } from './compareDrafts'
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { assistantDraftUpload, fetchRenderFonts, generateFlowSpec, safeFontFallback, type RenderFontOption } from './api'
import { flowDraftKey } from './brandStorage'
import CanvasRatioSelect from './components/CanvasRatioSelect'
import WorkbenchTopbar from './components/WorkbenchTopbar'
import { useLocale } from './LocaleContext'
import { fetchProviders, type ProviderPublic } from './providersApi'
import { CANVAS_RATIOS, DEFAULT_RENDER_STYLE, type CanvasRatio, type DiagramKind, type FlowWorkbenchCommand, type ImageFormat, type RenderStyle } from './types'

import { layoutFlowFixed, textWidth, type FlowLayout, type FlowPositions } from './flowLayout'
import { canvasToJpeg, jpegToPdf } from './flowPdf'
import { asFlowSpec, type FlowSpec, type FlowNode, type FlowEdge, type NodeKind } from './flowSpec'
import { sameNodeIds } from './assistantChangeset'
import type { AssistantDraft } from './components/ModelAssistant'

import { leaveSampleDescribe, leaveSampleFlow } from './flowLeaveSample'
import { DESCRIBE_TEXT_MAX } from './limits'
import { renderFontSizeOptions } from './renderFontSizes'

const FLOW_LIMITS = { nodes: 32, edges: 64, label: 24, title: 80, describe: DESCRIBE_TEXT_MAX } as const

const EMPTY_FLOW: FlowSpec = { title: '', nodes: [], edges: [] }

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

async function saveBlob(blob: Blob, filename: string): Promise<boolean> {
  const { isTauri } = await import('./desktopEnv')
  if (isTauri()) {
    const { downloadBytes } = await import('./download')
    return downloadBytes(filename, new Uint8Array(await blob.arrayBuffer()), blob.type || 'application/octet-stream')
  }
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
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
  zoomed,
}: {
  flow: FlowSpec
  svgRef: RefObject<SVGSVGElement>
  style: RenderStyle
  ratio: CanvasRatio
  onLayoutPending: (pending: boolean) => void
  positionsById?: FlowPositions
  onPositionsChange: (positions: FlowPositions) => void
  adjusting: boolean
  zoomed: boolean
}) {
  const { app } = useLocale()
  type DragState = { id: string; originX: number; originY: number; pointerId: number; grabX: number; grabY: number }
  const [result, setResult] = useState<{ layout: FlowLayout; nodes: FlowNode[]; edges: FlowEdge[]; fontSize: number; positionsKey: string }>()
  const [layoutError, setLayoutError] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 })
  const [editFrame, setEditFrame] = useState<FlowLayout['bounds']>()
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
  // Keep arrowheads legible on fine lines and compact on heavy lines.
  const arrowSize = Math.min(10, Math.max(7, 6 + strokeWidth * 1.5))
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
  const bounds = { xmin, ymin, width, height }
  // Freeze the screen transform during editing. Rerouting can change the
  // content bounds even when only one node moved.
  const frame = adjusting && editFrame ? editFrame : bounds
  useEffect(() => {
    setEditFrame(undefined)
  }, [adjusting, zoomed, ratio, style.fontSize, flow.nodes, flow.edges, flow.title])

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
    setEditFrame(frame)
    const base: FlowPositions = Object.fromEntries(result.layout.nodes.map(node => [node.id, { x: node.x, y: node.y }]))
    base[active.id] = { x: nextX, y: nextY }
    const nextLayout = layoutFlowFixed(flow, style.fontSize, base)
    skipWorkerRef.current = true
    setResult({ layout: nextLayout, nodes: flow.nodes, edges: flow.edges, fontSize: style.fontSize, positionsKey: JSON.stringify(base) })
    onPositionsChange(base)
  }

  return (
    <>
      {!ready && (
        <p role="status">{layoutError ? app.flow.layoutFailedRetry : app.busyLayoutEllipsis}</p>
      )}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        ref={svgRef}
        data-layout-ready={ready ? 'true' : 'false'}
        className={strokeWidth < 1.35 ? 'preview-image flow-preview-svg thin-strokes' : 'preview-image flow-preview-svg'}
        style={{
          // Size the screen viewport independently of the exported SVG dimensions.
          width: zoomed ? `max(100%, ${frame.width * 1.5}px)` : `min(100cqw, ${100 * frame.width / frame.height}cqh)`,
          aspectRatio: `${frame.width} / ${frame.height}`,
          overflow: adjusting ? 'visible' : undefined,
        }}
        width={width}
        height={height}
        viewBox={`${frame.xmin} ${frame.ymin} ${frame.width} ${frame.height}`}
        data-export-view-box={`${xmin} ${ymin} ${width} ${height}`}
        fontFamily={fontFamily}
        data-testid="flow-preview-svg"
      >
        <rect x={xmin} y={ymin} width={width} height={height} fill="#fff" />
        <title>{flow.title}</title>
        <defs>
          <marker id="flow-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse"
            markerWidth={arrowSize} markerHeight={arrowSize} orient="auto">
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
              <text textAnchor="middle" dominantBaseline="central" fontSize={style.fontSize}>
                {node.lines?.map((line, index, lines) => (
                  <tspan key={index} x={0} y={(index - (lines.length - 1) / 2) * style.fontSize * 1.25}>{line}</tspan>
                )) ?? data.label}
              </text>
            </g>
          )
        })}
        {layout.edges.filter(edge => edge.label && flow.edges[edge.index]).map(edge => {
          const label = edge.label!
          return (
            <g key={edge.index}>
              <rect x={label.x - label.width / 2} y={label.y - label.height / 2} width={label.width} height={label.height} fill="#fff" />
              <text textAnchor="middle" dominantBaseline="central" fontSize={style.fontSize}>
                {(edge.lines ?? [flow.edges[edge.index].label]).map((line, index, lines) => (
                  <tspan key={index} x={label.x} y={label.y + (index - (lines.length - 1) / 2) * style.fontSize * 1.25}>{line}</tspan>
                ))}
              </text>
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
  compareReader: Ref<CompareReader>
  onOpenCompare: () => void
  onKind: (kind: DiagramKind) => void
  onFlow: () => void
  onHome: () => void
  onLogin: () => void
  onChannel: () => void
  onUsage: () => void
  onPapers?: () => void
  onAssistantDraft?: (draft: AssistantDraft) => void
}

export default function FlowWorkbench({
  token,
  username = null,
  command = null,
  compareReader,
  onOpenCompare,
  onKind,
  onFlow,
  onHome,
  onLogin,
  onChannel,
  onUsage,
  onPapers,
  onAssistantDraft,
}: FlowWorkbenchProps) {
  const { locale, app: t } = useLocale()
  const leaveSampleSpec = leaveSampleFlow(t.flow)
  const leaveSampleText = leaveSampleDescribe(t.flow)
  const fontSizeOptions = renderFontSizeOptions(t.previewPanel)
  const kindLabels: Record<NodeKind, string> = t.flow.nodeKinds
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
  const [fontOptions, setFontOptions] = useState<RenderFontOption[]>(() => safeFontFallback())
  const [activeChannel, setActiveChannel] = useState<ProviderPublic | null>(null)
  const [positionsById, setPositionsById] = useState<FlowPositions | undefined>(() => savedDraft?.positionsById)
  const [adjusting, setAdjusting] = useState(false)
  const [zoomed, setZoomed] = useState(false)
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
      setError(t.flow.couldNotSaveTheDraftLocally)
    }
    if (token && !isEmptyFlow(flow)) void assistantDraftUpload(token, 'flow', flow).catch(() => undefined)
  }, [username, token, flow, describe, renderStyle, ratio, format, positionsById, locale])
  const emptyDraft = isEmptyFlow(flow)
  useImperativeHandle(compareReader, () => () => ({
    flow: emptyDraft ? undefined : flow.nodes.length && asFlowSpec(flow)
      ? { title: flow.title, flow, positions: positionsById, style: renderStyle,
          capture: async () => ({ kind: 'flow', spec: flow, positions: positionsById, style: renderStyle }) }
      : { title: flow.title, error: t.flow.flowchartSpecIsInvalid },
  }))
  const cold = emptyDraft && !manualOpen
  const loggedIn = Boolean(token)
  const describeLength = Array.from(describe.trim()).length
  const overLimit = describeLength > FLOW_LIMITS.describe

  const countLabel = useMemo(
    () =>
      t.flow.countLabel(flow.nodes.length, flow.edges.length),
    [flow.edges.length, flow.nodes.length, t],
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

  const applyAssistantFlow = useCallback((source: FlowSpec, next: FlowSpec) => {
    if (flowRef.current !== source && JSON.stringify(flowRef.current) !== JSON.stringify(source)) return false
    flowRef.current = next
    setFlow(next)
    if (!sameNodeIds(source, next)) {
      setPositionsById(undefined)
      setAdjusting(false)
    }
    setManualOpen(true)
    setError(null)
    return true
  }, [])

  useEffect(() => {
    onAssistantDraft?.({ diagramKind: 'flow', flowSpec: flow, issues: [], onLocate: () => {}, applyFlow: applyAssistantFlow, draftHydrated: true })
  }, [flow, applyAssistantFlow, onAssistantDraft])

  const confirmReplaceFlow = (message: string) => {
    if (isEmptyFlow(flowRef.current)) return true
    return window.confirm(message)
  }

  const handledFlowCommand = useRef<number>()
  useEffect(() => {
    if (!command || handledFlowCommand.current === command.nonce) return
    handledFlowCommand.current = command.nonce
    if (command.type === 'sample') {
      const ok = confirmReplaceFlow(t.flow.confirmReplaceSample(countLabelRef.current))
      if (!ok) return
      setFlow(leaveSampleSpec)
      setDescribe(leaveSampleText)
      setPositionsById(undefined)
      setAdjusting(false)
      setManualOpen(true)
      setError(null)
      setNotice({
        title: t.flow.leaveApprovalSampleLoaded,
        items: [
          t.flow.sampleHint(leaveSampleSpec.nodes.length, leaveSampleSpec.edges.length),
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
    if (command.type === 'adopt' && command.spec) {
      setFlow(command.spec)
      if (typeof command.text === 'string') setDescribe(command.text.slice(0, FLOW_LIMITS.describe))
      setPositionsById(command.positions)
      if (command.style) setRenderStyle(command.style)
      setAdjusting(false)
      setManualOpen(true)
      setError(null)
      setNotice(null)
    }
    // 只跟 command.nonce：locale 变化时不能重跑，否则欢迎页切语言会再次 confirm/覆盖草稿
  }, [command])

  const starters = [
    {
      id: 'leave',
      label: t.flow.leaveApproval,
      text: leaveSampleText,
    },
    {
      id: 'order',
      label: t.flow.orderPayment,
      text:
        t.flow.userSubmitsAnOrderAndChooses,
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
    if (!confirmReplaceFlow(t.flow.confirmReplaceSample(countLabel))) return
    setFlow(leaveSampleSpec)
    setDescribe(leaveSampleText)
    setPositionsById(undefined)
    setAdjusting(false)
    setManualOpen(true)
    setError(null)
    setNotice({
      title: t.flow.leaveApprovalSampleLoaded,
      items: [countSampleHint(leaveSampleSpec)],
    })
  }

  function countSampleHint(spec: FlowSpec) {
    return t.flow.sampleHint(spec.nodes.length, spec.edges.length)
  }

  function handleExport() {
    const payload = {
      kind: 'flow',
      title: flow.title,
      nodes: flow.nodes,
      edges: flow.edges,
    }
    const name = (flow.title.trim() || (t.flow.flowchart)).replace(/[\\/:*?"<>|]+/g, '_')
    void saveBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `${name}.json`).then((saved) => {
      if (saved) setNotice({ title: t.flow.exportedFile(name) })
    })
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
      if (!incoming) throw new Error(t.flow.flowchartSpecIsInvalid)
      const ok = confirmReplaceFlow(t.flow.confirmReplaceImported(countLabel))
      if (!ok) return
      setFlow(incoming)
      setPositionsById(undefined)
      setAdjusting(false)
      setManualOpen(true)
      setError(null)
      setNotice({
        title: t.flow.importedFile(file.name),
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
    const ok = confirmReplaceFlow(t.flow.confirmReplaceGenerate(countLabel))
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
      if (!spec) throw new Error(t.flow.invalidFlowchartSpec)
      setFlow(spec)
      setPositionsById(undefined)
      setAdjusting(false)
      setManualOpen(true)
      setNotice({
        title: t.flow.flowchartSpecGenerated,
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

  async function download(target: ImageFormat | 'pdf' = format) {
    if (!svgRef.current || emptyDraft || svgRef.current.dataset.layoutReady !== 'true') return
    const name = (flow.title.trim() || (t.flow.flowchart)).replace(/[\\/:*?"<>|]+/g, '_')
    // Preview styles live in the page stylesheet. Export the original stroke
    // attributes and render PNG at its final resolution in a single pass.
    const svg = svgRef.current.cloneNode(true) as SVGSVGElement
    svg.removeAttribute('class')
    svg.removeAttribute('style')
    svg.setAttribute('viewBox', svg.dataset.exportViewBox!)
    svg.removeAttribute('data-export-view-box')
    svg.setAttribute('color', '#161616')
    const { width, height } = svg.viewBox.baseVal
    const scale = Math.min(3, 8192 / Math.max(width, height, 1))
    const pixelWidth = Math.max(1, Math.round(width * scale))
    const pixelHeight = Math.max(1, Math.round(height * scale))
    if (target === 'png') {
      svg.setAttribute('width', String(pixelWidth))
      svg.setAttribute('height', String(pixelHeight))
    }
    const blob = new Blob([new XMLSerializer().serializeToString(svg)], {
      type: 'image/svg+xml;charset=utf-8',
    })
    if (target === 'svg') {
      await saveBlob(blob, `${name}.svg`)
      return
    }
    const url = URL.createObjectURL(blob)
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = pixelWidth
      canvas.height = pixelHeight
      const context = canvas.getContext('2d')
      if (!context) throw new Error('canvas')
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      if (target === 'pdf') {
        const jpeg = await canvasToJpeg(canvas)
        await saveBlob(jpegToPdf(jpeg, pixelWidth, pixelHeight), `${name}.pdf`)
        return
      }
      await new Promise<void>((resolve, reject) => {
        canvas.toBlob((png) => {
          if (!png) {
            reject(new Error('png'))
            return
          }
          void saveBlob(png, `${name}.png`).then(() => resolve(), reject)
        }, 'image/png')
      })
    } catch {
      setError(target === 'pdf' ? t.flow.pdfExportFailed : t.flow.pngExportFailed)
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
        onOpenCompare={onOpenCompare}
        onFlow={onFlow}
        onDiagramKindChange={onKind}
        onHome={onHome}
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
                <strong>{t.flow.generationFailed}</strong>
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
                  <h3 id="flow-describe-title">{t.flow.describeTheProcess}</h3>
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
                    t.flow.eGEmployeeSubmitsARequest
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
                      {t.flow.leaveSample}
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
                          ? t.flow.generateFlowchartSpec
                          : t.flow.replaceDraftWithANewDescription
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
                      t.flow.generateFlowchart
                    ) : t.flow.regenerateFlowchart}
                  </button>
                </div>
              </section>

              {cold ? (
                <div className="cold-manual">
                  <button type="button" className="link-btn" onClick={() => setManualOpen(true)} data-testid="open-manual-edit">
                    {t.flow.orAddNodesLinksManually}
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
                      placeholder={t.flow.eGLeaveApproval}
                      onChange={(event) => setFlow((current) => ({ ...current, title: event.target.value }))}
                      data-testid="flow-title-input"
                    />
                  </label>

                  <div className="section-head">
                    <h3>
                      {t.flow.nodes} <span className="count">{flow.nodes.length}</span>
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
                              label: t.flow.newStep,
                              type: 'process',
                            },
                          ],
                        }))
                      }
                      data-testid="add-flow-node"
                    >
                      {t.flow.addNode}
                    </button>
                  </div>

                  {flow.nodes.length === 0 ? (
                    <p className="hint spec-empty">
                      {t.flow.addNodesOrLoadTheLeave}
                    </p>
                  ) : (
                    <div className="card-list">
                      {flow.nodes.map((node, index) => (
                        <article key={node.id} className="card" data-testid={`flow-node-${index}`}>
                          <div className="card-head">
                            <span className="card-index">
                              {t.flow.nodeNumber(index + 1)}
                            </span>
                            <button
                              type="button"
                              className="icon-btn icon-btn-danger"
                              disabled={busy}
                              onClick={() => removeNode(node.id)}
                              aria-label={
                                t.flow.deleteNode(node.label || index + 1)
                              }
                            >
                              ×
                            </button>
                          </div>
                          <div className="card-row">
                            <label className="field">
                              <span className="field-label">{t.flow.type}</span>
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
                              <span className="field-label">{t.flow.label}</span>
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
                      {t.flow.links} <span className="count">{flow.edges.length}</span>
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
                      {t.flow.addLink}
                    </button>
                  </div>

                  {flow.nodes.length < 2 ? (
                    <p className="hint spec-empty">
                      {t.flow.needAtLeast2NodesTo}
                    </p>
                  ) : flow.edges.length === 0 ? (
                    <p className="hint spec-empty">
                      {t.flow.connectNodesInProcessOrder}
                    </p>
                  ) : (
                    <div className="card-list">
                      {flow.edges.map((edge, index) => (
                        <article key={`${edge.from}-${edge.to}-${index}`} className="card" data-testid={`flow-edge-${index}`}>
                          <div className="card-head">
                            <span className="card-index">
                              {t.flow.linkNumber(index + 1)}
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
                              aria-label={t.flow.deleteLink(index + 1)}
                            >
                              ×
                            </button>
                          </div>
                          <div className="card-row">
                            <label className="field">
                              <span className="field-label">{t.flow.from}</span>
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
                              <span className="field-label">{t.flow.to}</span>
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
                              <span className="field-label">{t.flow.guard}</span>
                              <input
                                className="input"
                                value={edge.label}
                                maxLength={16}
                                placeholder={t.flow.eGYesNo}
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
                    {t.flow.limits(FLOW_LIMITS.nodes, FLOW_LIMITS.edges, FLOW_LIMITS.label)}
                  </p>
                </div>
              )}
            </div>
          </section>

          <section className="panel preview" id="preview-panel">
            <div className="foot-settings" style={{ padding: '10px 14px' }}>
              <label className="canvas-ratio">
                {t.flow.font}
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
                {t.flow.fontSize}
                <select
                  value={renderStyle.fontSize}
                  disabled={busy}
                  onChange={(event) =>
                    setRenderStyle((current) => ({ ...current, fontSize: Number(event.target.value) }))
                  }
                >
                  {fontSizeOptions.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="canvas-ratio">
                {t.flow.lineWidth}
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
              <div className="tabs" role="tablist" aria-label={t.flow.previewTabs}>
                <button type="button" role="tab" aria-selected className="tab is-active">
                  {t.flow.flowchart2}
                </button>
              </div>
              {!emptyDraft ? (
                <div className="preview-tools">
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-pressed={adjusting}
                    disabled={busy}
                    title={t.flow.dragNodesToAdjustEdgesReroute}
                    onClick={() => setAdjusting((current) => !current)}
                    data-testid="flow-adjust-toggle"
                  >
                    {adjusting ? t.preview.endAdjust : t.preview.startAdjust}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-pressed={zoomed}
                    disabled={busy || layoutPending}
                    onClick={() => setZoomed(current => !current)}
                    data-testid="flow-zoom-toggle"
                  >
                    {zoomed ? t.preview.fitWindow : t.preview.zoomIn}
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
                {t.flow.dragNodesOnReleasePositionsStay}
              </p>
            ) : null}

            <div className={`stage flow-stage${emptyDraft ? ' is-empty' : zoomed ? ' is-zoomed' : ''}${busy ? ' is-busy' : ''}`} aria-busy={busy}>
              {emptyDraft ? (
                <div className={`empty${cold ? ' is-cold' : ''}`} data-testid="preview-empty">
                  <svg className="empty-sketch" viewBox="0 0 360 132" aria-hidden="true">
                    <rect x="130" y="8" width="100" height="28" rx="14" />
                    <text x="180" y="22">
                      {t.flow.start}
                    </text>
                    <line className="sketch-line" x1="180" y1="36" x2="180" y2="52" />
                    <rect x="120" y="52" width="120" height="28" rx="2" />
                    <text x="180" y="66">
                      {t.flow.process}
                    </text>
                    <line className="sketch-line" x1="180" y1="80" x2="180" y2="96" />
                    <polygon points="180,96 210,112 180,128 150,112" />
                    <text x="180" y="114">
                      {t.flow.if}
                    </text>
                  </svg>
                  <p className="empty-title">{cold ? t.preview.emptyStart : t.preview.emptyNone}</p>
                  {cold ? (
                    <>
                      <p className="hint">
                        {t.flow.describeAProcessOnTheLeft}
                      </p>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={loadSample}
                        disabled={busy}
                        data-testid="preview-load-sample"
                      >
                        {t.flow.loadLeaveSample}
                      </button>
                    </>
                  ) : (
                    <p className="hint">
                      {t.flow.specReadyPreviewUpdatesAsYou}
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
                    zoomed={zoomed}
                  />
                </div>
              )}

              {busy && (
                <div className="stage-loading" data-testid="preview-loading" role="status">
                  <div className="stage-loading-card">
                    <span className="spinner" aria-hidden="true" />
                    <div className="stage-loading-copy">
                      <strong>{t.preview.busyGen}</strong>
                      <span>{t.flow.modelIsArrangingNodesAndLinks}</span>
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
                        {(flow.title.trim() || (t.flow.flowchart)) + '.' + format}
                      </code>
                      <span className="muted">
                        {t.flow.localPreviewUpdatesLive}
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
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy || layoutPending}
                        onClick={() => void download('pdf')}
                        data-testid="download-pdf"
                      >
                        {t.previewPanel.exportCurrentPdf}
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
