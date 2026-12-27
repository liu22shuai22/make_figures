import { useMemo } from 'react'
import { layoutFlow } from '../flowLayout'
import type { FlowSpec } from '../flowSpec'
import { useLocale } from '../LocaleContext'
import { DEFAULT_RENDER_STYLE } from '../types'

export default function FlowCompareSvg({ flow }: { flow: FlowSpec }) {
  const { app } = useLocale()
  const layout = useMemo(() => layoutFlow(flow, DEFAULT_RENDER_STYLE.fontSize), [flow])
  const { xmin, ymin, width, height } = layout.bounds
  const strokeWidth = DEFAULT_RENDER_STYLE.lineWidth

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      className="compare-flow"
      viewBox={`${xmin} ${ymin} ${width} ${height}`}
      fontFamily="SimSun, Songti SC, serif"
      role="img"
      aria-label={flow.title || app.flow.flowchart}
    >
      <rect x={xmin} y={ymin} width={width} height={height} fill="#fff" />
      <defs>
        <marker id="compare-flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto">
          <path d="M0 0L10 5L0 10Z" fill="currentColor" />
        </marker>
      </defs>
      {flow.title ? (
        <text x={layout.bounds.xmin + layout.bounds.width / 2} y="28" textAnchor="middle" fontSize={DEFAULT_RENDER_STYLE.fontSize + 4}>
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
            <text textAnchor="middle" dominantBaseline="central" fontSize={DEFAULT_RENDER_STYLE.fontSize}>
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
            <text x={label.x} y={label.y} textAnchor="middle" dominantBaseline="central" fontSize={DEFAULT_RENDER_STYLE.fontSize}>
              {flow.edges[edge.index].label}
            </text>
          </g>
        )
      })}
    </svg>
  )
}
