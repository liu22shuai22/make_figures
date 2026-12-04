import { useMemo, useState } from 'react'
import { compact, niceMax, number, tokens, type UsageDay } from '../usage'
import { useLocale } from '../LocaleContext'

interface Props {
  series: UsageDay[]
  /** 悬停某天时回传，离开时 null —— 上方账本跟着 scrub */
  onInspect?: (day: UsageDay | null) => void
}

/** 扁平堆叠柱：下层输入、上层输出，悬停看明细 */
export default function UsageFlatChart({ series, onInspect }: Props) {
  const { app } = useLocale()
  const u = app.usage
  const [hovered, setHovered] = useState<number | null>(null)

  const maxValue = useMemo(() => niceMax(Math.max(...series.map((day) => tokens(day)), 1)), [series])
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => Math.round(maxValue * ratio))
  const width = 1000
  const height = 240
  const pad = { top: 16, right: 12, bottom: 36, left: 48 }
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom
  const gap = series.length > 20 ? 0.28 : 0.36
  const barW = plotW / Math.max(series.length, 1)
  const active = hovered != null ? series[hovered] : series.find((day) => day.isToday) ?? null
  const activeIdx = hovered ?? series.findIndex((day) => day.isToday)

  const inspect = (index: number | null) => {
    setHovered(index)
    onInspect?.(index == null ? null : series[index] ?? null)
  }

  return (
    <div className="usage-flat-chart" data-testid="usage-flat-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={u.chartAria(series.length)}
        className="usage-flat-svg"
      >
        {ticks.map((tick) => {
          const y = pad.top + plotH - (tick / maxValue) * plotH
          return (
            <g key={tick}>
              <line
                className="chart-grid-line"
                x1={pad.left}
                x2={width - pad.right}
                y1={y}
                y2={y}
              />
              <text className="chart-tick" x={pad.left - 8} y={y + 4} textAnchor="end">
                {compact(tick)}
              </text>
            </g>
          )
        })}
        <line
          className="chart-axis-line"
          x1={pad.left}
          x2={width - pad.right}
          y1={pad.top + plotH}
          y2={pad.top + plotH}
        />

        {series.map((day, index) => {
          const total = tokens(day)
          const x = pad.left + index * barW + (barW * gap) / 2
          const w = Math.max(2, barW * (1 - gap))
          const inH = (day.input_tokens / maxValue) * plotH
          const outH = (day.output_tokens / maxValue) * plotH
          const base = pad.top + plotH
          const selected = index === activeIdx
          return (
            <g
              key={day.day}
              className={'usage-flat-col' + (selected ? ' is-active' : '')}
              onMouseEnter={() => inspect(index)}
              onMouseLeave={() => inspect(null)}
              onFocus={() => inspect(index)}
              onBlur={() => inspect(null)}
            >
              {day.isToday && hovered == null && (
                <rect
                  className="chart-today"
                  x={pad.left + index * barW}
                  y={pad.top}
                  width={barW}
                  height={plotH}
                />
              )}
              {selected && hovered != null && (
                <line
                  className="chart-scrub-rule"
                  x1={x + w / 2}
                  x2={x + w / 2}
                  y1={pad.top}
                  y2={base}
                />
              )}
              {total > 0 && (
                <>
                  <rect
                    className="usage-flat-in"
                    x={x}
                    y={base - inH}
                    width={w}
                    height={Math.max(inH, day.input_tokens > 0 ? 1.5 : 0)}
                    rx={1.5}
                  />
                  <rect
                    className="usage-flat-out"
                    x={x}
                    y={base - inH - outH}
                    width={w}
                    height={Math.max(outH, day.output_tokens > 0 ? 1.5 : 0)}
                    rx={1.5}
                  />
                </>
              )}
              {day.unreported_calls > 0 && (
                <line
                  className="chart-missing"
                  x1={x + w / 2}
                  x2={x + w / 2}
                  y1={pad.top + 4}
                  y2={base - inH - outH - 4}
                />
              )}
              {(index % Math.ceil(series.length / 8) === 0 || day.isToday) && (
                <text
                  className={'chart-x' + (day.isToday ? ' chart-x-today' : '')}
                  x={x + w / 2}
                  y={height - 12}
                  textAnchor="middle"
                >
                  {day.label}
                </text>
              )}
              <rect
                className="chart-hit"
                x={pad.left + index * barW}
                y={pad.top}
                width={barW}
                height={plotH}
                tabIndex={0}
              />
            </g>
          )
        })}
      </svg>

      {active && (
        <div className="usage-flat-tip" data-testid="usage-flat-tip">
          <strong>
            {active.day}
            {active.isToday && <span className="usage-today-tag">{u.today}</span>}
          </strong>
          <span>
            <i className="usage-dot" aria-hidden="true" />
            {u.input} {number(active.input_tokens)}
          </span>
          <span>
            <i className="usage-dot usage-dot-out" aria-hidden="true" />
            {u.output} {number(active.output_tokens)}
          </span>
          <span>
            {u.total} {number(tokens(active))}
            {active.unreported_calls > 0 ? ` · ${u.unreportedCalls(number(active.unreported_calls))}` : ''}
          </span>
        </div>
      )}
    </div>
  )
}
