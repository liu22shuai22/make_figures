import { useEffect, useState } from 'react'
import type { FlowLayout, FlowPositions } from '../flowLayout'
import type { VersionItem } from '../compareVersions'
import type { FlowSpec } from '../flowSpec'
import { useLocale } from '../LocaleContext'
import { FONT_CSS } from '../flowFonts'
import { DEFAULT_RENDER_STYLE, type RenderStyle } from '../types'

export function prepareFlowPreview(flow: FlowSpec, signal: AbortSignal, fontSize = DEFAULT_RENDER_STYLE.fontSize,
  positions?: FlowPositions): Promise<FlowLayout> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../flowLayout.worker.ts', import.meta.url), { type: 'module' })
    const finish = () => {
      worker.terminate()
      signal.removeEventListener('abort', cancel)
    }
    const cancel = () => {
      finish()
      reject(signal.reason)
    }
    worker.onmessage = (event: MessageEvent<FlowLayout>) => {
      finish()
      resolve(event.data)
    }
    worker.onerror = () => {
      finish()
      reject(new Error('Layout failed'))
    }
    signal.addEventListener('abort', cancel, { once: true })
    worker.postMessage({ spec: flow, fontSize, positions })
  })
}

export default function FlowCompareSvg({ flow, positions, prepared, style = DEFAULT_RENDER_STYLE, highlight }: {
  flow: FlowSpec; positions?: FlowPositions; style?: RenderStyle; prepared?: FlowLayout
  highlight?: VersionItem
}) {
  const { app } = useLocale()
  const [result, setResult] = useState<{ flow: FlowSpec; layout?: FlowLayout }>()
  useEffect(() => {
    if (prepared) return
    const controller = new AbortController()
    prepareFlowPreview(flow, controller.signal, style.fontSize, positions)
      .then(layout => { if (!controller.signal.aborted) setResult({ flow, layout }) })
      .catch(() => { if (!controller.signal.aborted) setResult({ flow }) })
    return () => controller.abort()
  }, [flow, style.fontSize, positions, prepared])
  if (!prepared && result?.flow !== flow) return <p role="status">{app.busyLayoutEllipsis}</p>
  const layout = prepared ?? result?.layout
  if (!layout) return <p role="alert">{app.flow.layoutFailedRetry}</p>
  return <FlowDrawing flow={flow} layout={layout} style={style} title={flow.title || app.flow.flowchart} highlight={highlight} />
}

export function FlowDrawing({ flow, layout, style = DEFAULT_RENDER_STYLE, title, highlight }: {
  flow: FlowSpec; layout: FlowLayout; style?: RenderStyle; title: string
  highlight?: VersionItem
}) {
  const { xmin, ymin, width, height } = layout.bounds
  const strokeWidth = style.lineWidth * 96 / 72
  const arrowSize = Math.min(10, Math.max(7, 6 + strokeWidth * 1.5))

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      color="black"
      className="compare-flow"
      viewBox={`${xmin} ${ymin} ${width} ${height}`}
      fontFamily={FONT_CSS[style.font]}
      role="img"
      aria-label={title}
    >
      <rect x={xmin} y={ymin} width={width} height={height} fill="#fff" />
      <defs>
        <marker id="compare-flow-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth={arrowSize} markerHeight={arrowSize} orient="auto">
          <path d="M0 0L10 5L0 10Z" fill="currentColor" />
        </marker>
      </defs>
      {flow.title ? (
        <text x={layout.bounds.xmin + layout.bounds.width / 2} y="28" textAnchor="middle" fontSize={style.fontSize + 4}>
          {flow.title}
        </text>
      ) : null}
      {layout.edges.map((edge) => (
        <path
          key={edge.index}
          d={edge.points.map((point, index) => `${index ? 'L' : 'M'}${point.x} ${point.y}`).join(' ')}
          fill="none"
          stroke={highlight?.edge === edge.index ? '#245ce8' : 'currentColor'}
          strokeWidth={highlight?.edge === edge.index ? 3 : strokeWidth}
          markerEnd="url(#compare-flow-arrow)"
        />
      ))}
      {layout.nodes.map((node) => {
        const data = flow.nodes.find((item) => item.id === node.id)
        if (!data) return null
        return (
          <g key={node.id} transform={`translate(${node.x} ${node.y})`}>
            {data.type === 'decision' ? (
              <polygon
                points={`0,${-node.height / 2} ${node.width / 2},0 0,${node.height / 2} ${-node.width / 2},0`}
                fill="#fff"
                stroke="currentColor"
                strokeWidth={strokeWidth}
              />
            ) : (
              <rect
                x={-node.width / 2}
                y={-node.height / 2}
                width={node.width}
                height={node.height}
                rx={data.type === 'process' ? 2 : node.height / 2}
                fill="#fff"
                stroke="currentColor"
                strokeWidth={strokeWidth}
              />
            )}
            <text textAnchor="middle" dominantBaseline="central" fontSize={style.fontSize}>
              {data.label}
            </text>
          </g>
        )
      })}
      {layout.nodes.filter(node => node.id === highlight?.nodeId).map(node => (
        <rect key={node.id} x={node.x - node.width / 2 - 4} y={node.y - node.height / 2 - 4}
          width={node.width + 8} height={node.height + 8} rx="5" fill="none" stroke="#245ce8" strokeWidth="3" />
      ))}
      {layout.edges.filter((edge) => edge.label && flow.edges[edge.index]).map((edge) => {
        const label = edge.label!
        return (
          <g key={`label-${edge.index}`}>
            <rect x={label.x - label.width / 2} y={label.y - label.height / 2} width={label.width} height={label.height} fill="#fff" />
            <text x={label.x} y={label.y} textAnchor="middle" dominantBaseline="central" fontSize={style.fontSize}>
              {flow.edges[edge.index].label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
