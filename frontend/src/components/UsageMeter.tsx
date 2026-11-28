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

/** 双墨计量管：今日液面为主角，刷新时短促上涌再落定 */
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
  const fillPct = Math.min(100, (todayTotal / ceiling) * 100)
  const inShare = todayTotal > 0 ? (todayInput / todayTotal) * 100 : 50
  const outShare = 100 - inShare
  const [surging, setSurging] = useState(false)

  useEffect(() => {
    if (surgeKey <= 0) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setSurging(true)
    const timer = window.setTimeout(() => setSurging(false), 720)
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

      <div className="usage-meter-tube-wrap" role="img" aria-label={aria}>
        <div className="usage-meter-tube" data-testid="usage-tube">
          <div
            className="usage-meter-liquid"
            style={{
              ['--meter-fill' as string]: `${fillPct}%`,
              ['--meter-in' as string]: `${inShare}%`,
            }}
          >
            <span className="usage-meter-chamber is-in" style={{ flexGrow: inShare, flexBasis: 0 }} />
            <span className="usage-meter-chamber is-out" style={{ flexGrow: outShare, flexBasis: 0 }} />
          </div>
          <div className="usage-meter-glass" aria-hidden="true" />
        </div>
        <div className="usage-meter-scale" aria-hidden="true">
          <span>{number(ceiling)}</span>
          <span>0</span>
        </div>
      </div>

      <p className="usage-split usage-meter-split">
        <span>
          <i className="usage-dot" aria-hidden="true" />
          {u.input} <b>{number(todayInput)}</b>
          {inputPct != null && <em>{inputPct}%</em>}
        </span>
        <span>
          <i className="usage-dot usage-dot-out" aria-hidden="true" />
          {u.output} <b>{number(todayOutput)}</b>
          {outputPct != null && <em>{outputPct}%</em>}
        </span>
      </p>
    </section>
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
    const duration = Math.min(900, 420 + Math.log10(Math.max(value, 1)) * 180)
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
