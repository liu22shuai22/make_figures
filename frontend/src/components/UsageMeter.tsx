import { useEffect, useState } from 'react'
import { number } from '../usage'
import { useLocale } from '../LocaleContext'

interface Props {
  todayInput: number
  todayOutput: number
  totalInput: number
  totalOutput: number
  todayCalls: number
  todayUnreported: number
  peakTokens: number
  surgeKey: number
  inputPct: number | null
  outputPct: number | null
}

/** 克制双色条：输入 / 输出对照，外加一条相对峰值。 */
export default function UsageMeter({
  todayInput,
  todayOutput,
  totalInput,
  totalOutput,
  todayCalls,
  todayUnreported,
  peakTokens,
  surgeKey,
  inputPct,
  outputPct,
}: Props) {
  const { app } = useLocale()
  const u = app.usage
  const todayTotal = todayInput + todayOutput
  const totalTokens = totalInput + totalOutput
  const ceiling = Math.max(peakTokens, todayTotal, 1)
  const peakPct = Math.min(100, (todayTotal / ceiling) * 100)
  const wellMax = Math.max(todayInput, todayOutput, 1)
  const inLevel = todayInput > 0 ? Math.max(8, (todayInput / wellMax) * 100) : 0
  const outLevel = todayOutput > 0 ? Math.max(8, (todayOutput / wellMax) * 100) : 0
  const [surging, setSurging] = useState(false)

  useEffect(() => {
    if (surgeKey <= 0) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setSurging(true)
    const timer = window.setTimeout(() => setSurging(false), 520)
    return () => window.clearTimeout(timer)
  }, [surgeKey])

  const aria = u.meterAria(
    number(todayInput),
    inputPct ?? 0,
    number(todayOutput),
    outputPct ?? 0,
    number(todayTotal),
  )

  return (
    <section className={'usage-meter' + (surging ? ' is-surging' : '')} aria-label={u.overview} data-testid="usage-meter">
      <div className="usage-meter-readout">
        <div className="usage-meter-today" data-testid="usage-today">
          <p className="usage-label">{u.todayConfirmed}</p>
          <p className="usage-meter-value">
            <CountUp value={todayTotal} />
          </p>
          <p className="usage-meta">
            {todayCalls > 0 ? u.calls(number(todayCalls)) : u.noCallsToday}
            {todayUnreported > 0 && u.unreported(number(todayUnreported))}
          </p>
        </div>
        <div className="usage-meter-total" data-testid="usage-total">
          <p className="usage-label">{u.totalConfirmed}</p>
          <p className="usage-meter-total-value">
            <CountUp value={totalTokens} />
          </p>
          {totalTokens > 0 && todayTotal > 0 && (
            <p className="usage-meter-share">
              {u.todayShare}{' '}
              <b>{Math.min(100, Math.round((todayTotal / totalTokens) * 100))}%</b>
            </p>
          )}
        </div>
      </div>

      <div className="usage-ink" role="img" aria-label={aria} data-testid="usage-tube">
        <div className="usage-ink-rows">
          <Row tone="in" label={u.input} value={todayInput} pct={inputPct} level={inLevel} />
          <Row tone="out" label={u.output} value={todayOutput} pct={outputPct} level={outLevel} />
        </div>

        <div className="usage-peak-rail">
          <div className="usage-peak-head">
            <span>{u.peakToday}</span>
            <b>{Math.round(peakPct)}%</b>
          </div>
          <div className="usage-peak-track" aria-hidden="true">
            <span
              className="usage-peak-fill"
              style={{ width: `${todayTotal > 0 ? Math.max(peakPct, 4) : 0}%` }}
            />
          </div>
          <div className="usage-peak-labels" aria-hidden="true">
            <span>0</span>
            <span>{u.peakScale(number(ceiling))}</span>
          </div>
        </div>
      </div>
    </section>
  )
}

function Row({
  tone,
  label,
  value,
  pct,
  level,
}: {
  tone: 'in' | 'out'
  label: string
  value: number
  pct: number | null
  level: number
}) {
  return (
    <div className={'usage-ink-row is-' + tone}>
      <div className="usage-ink-row-meta">
        <span className="usage-ink-row-label">
          <i className={'usage-dot' + (tone === 'out' ? ' usage-dot-out' : '')} aria-hidden="true" />
          {label}
        </span>
        <span className="usage-ink-row-value">
          <b>
            <CountUp value={value} />
          </b>
          {pct != null ? <em>{pct}%</em> : null}
        </span>
      </div>
      <div className="usage-ink-row-track">
        <span className="usage-ink-row-fill" style={{ width: `${level}%` }} />
      </div>
    </div>
  )
}

function CountUp({ value }: { value: number }) {
  const [display, setDisplay] = useState(0)

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplay(value)
      return
    }
    const start = performance.now()
    const duration = Math.min(720, 360 + Math.log10(Math.max(value, 1)) * 140)
    let frame = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      const eased = 1 - (1 - t) ** 3
      setDisplay(Math.round(value * eased))
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [value])

  return <>{number(display)}</>
}
