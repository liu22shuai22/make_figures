import { useEffect, useState } from 'react'
import type { FlowLayout, FlowPositions } from '../flowLayout'
import type { FlowSpec } from '../flowSpec'
import { useLocale } from '../LocaleContext'
import { FONT_CSS } from '../flowFonts'
import { DEFAULT_RENDER_STYLE, type RenderStyle } from '../types'

export default function FlowCompareSvg({ flow, positions, style = DEFAULT_RENDER_STYLE }: { flow: FlowSpec; positions?: FlowPositions; style?: RenderStyle }) {
  const { app } = useLocale()
  const [result, setResult] = useState<{ flow: FlowSpec; layout?: FlowLayout }>()
  useEffect(() => {
    const worker = new Worker(new URL('../flowLayout.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<FlowLayout>) => {
      setResult({ flow, layout: event.data })
      worker.terminate()
    }
    worker.onerror = () => {
      setResult({ flow })
      worker.terminate()
    }
    worker.postMessage({ spec: flow, fontSize: style.fontSize, positions })
    return () => worker.terminate()
  }, [flow, style.fontSize, positions])
  if (result?.flow !== flow) return <p role="status">{app.busyLayoutEllipsis}</p>
  if (!result.layout) return <p role="alert">{app.flow.layoutFailedRetry}</p>
  const layout = result.layout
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
      aria-label={flow.title || app.flow.flowchart}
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
          stroke="currentColor"
          strokeWidth={strokeWidth}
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
