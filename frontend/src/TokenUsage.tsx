import { invalidateSession, loadSession } from './auth'
import { apiUrl } from './apiBase'
import { useEffect, useMemo, useState } from 'react'
import BrandMark from './components/BrandMark'
import ProviderIcon from './components/ProviderIcon'
import UsageFlatChart from './components/UsageFlatChart'
import {
  buildSeries,
  clockTime,
  filterDailyByPeriod,
  number,
  periodDays,
  sumDaily,
  tokens,
  USAGE_PERIODS,
  type Counts,
  type Usage,
  type UsageChannel,
  type UsageDay,
  type UsagePeriod,
} from './usage'
import { useLocale } from './LocaleContext'
import type { AppCopy } from './appLocale'

interface Props {
  onBack: () => void
}

function splitPercent(input: number, output: number) {
  const whole = input + output
  if (whole <= 0) return null
  const inputPct = Math.round((input / whole) * 100)
  return { inputPct, outputPct: 100 - inputPct }
}

function usageStory(
  windowTokens: number,
  lifetimeTokens: number,
  series: ReturnType<typeof buildSeries>,
  period: UsagePeriod,
  u: AppCopy['usage'],
) {
  if (lifetimeTokens <= 0 || windowTokens <= 0) return null
  const share = Math.max(1, Math.round((windowTokens / lifetimeTokens) * 100))
  if (period === 'today') {
    const peak = Math.max(...series.map((day) => tokens(day)), 0)
    if (windowTokens >= peak && series.length > 1) return u.peakStory(series.length, share)
  }
  return u.shareStory(share)
}

function periodLabel(period: UsagePeriod, u: AppCopy['usage']) {
  if (period === 'today') return u.periodToday
  if (period === '7d') return u.period7d
  if (period === '30d') return u.period30d
  return u.periodAll
}

const ICON_KEYWORDS: Array<[RegExp, string]> = [
  [/siliconflow|硅基流动/, 'siliconflow'],
  [/deepseek/, 'deepseek'],
  [/openai/, 'openai'],
  [/anthropic|claude/, 'anthropic'],
  [/gemini|generativelanguage/, 'gemini'],
  [/openrouter/, 'openrouter'],
  [/tokenmore/, 'tokenmore'],
  [/moonshot|kimi|月之暗面/, 'moonshot'],
  [/dashscope|aliyuncs|通义|qwen/, 'dashscope'],
  [/zhipu|bigmodel|智谱/, 'zhipu'],
  [/doubao|volces|ark\.cn|豆包/, 'doubao'],
  [/qianfan|baidu|文心/, 'baidu'],
  [/minimax/, 'minimax'],
  [/stepfun|阶跃/, 'stepfun'],
  [/baichuan|百川/, 'baichuan'],
  [/lingyiwanwu|\byi\b/, 'yi'],
  [/spark|xfyun|星火/, 'spark'],
  [/sensenova|商汤/, 'sensenova'],
  [/modelscope|魔搭/, 'modelscope'],
  [/groq/, 'groq'],
  [/mistral/, 'mistral'],
  [/\bx\.ai\b|xai|grok/, 'xai'],
  [/together/, 'together'],
  [/fireworks/, 'fireworks'],
  [/ollama|11434|localhost|127\.0\.0\.1/, 'ollama'],
  [/hunyuan|混元/, 'hunyuan'],
  [/xiaomi|小米/, 'xiaomi'],
  [/newapi|new-api/, 'newapi'],
]

function inferProviderIconId(id: string, name: string): string {
  const hay = `${id} ${name}`.toLowerCase()
  for (const [pattern, iconId] of ICON_KEYWORDS) {
    if (pattern.test(hay)) return iconId
  }
  return 'custom'
}

export default function TokenUsage({ onBack }: Props) {
  const { app } = useLocale()
  const u = app.usage
  const [usage, setUsage] = useState<Usage>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [updatedAt, setUpdatedAt] = useState<Date>()
  const [period, setPeriod] = useState<UsagePeriod>('30d')
  const [inspectDay, setInspectDay] = useState<UsageDay | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(false)
    void (async () => {
      try {
        const token = loadSession()?.token
        const response = await fetch(apiUrl('/api/usage'), {
          signal: controller.signal,
          cache: 'no-store',
          headers: { Authorization: `Bearer ${token ?? ''}` },
        })
        if (response.status === 401) invalidateSession(token)
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const data: Usage = await response.json()
        if (controller.signal.aborted) return
        setUsage(data)
        setUpdatedAt(new Date())
      } catch {
        if (!controller.signal.aborted) setError(true)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    })()
    return () => controller.abort()
  }, [refresh])

  useEffect(() => {
    setInspectDay(null)
  }, [period, usage])

  const seriesDays = useMemo(() => {
    if (!usage) return 30
    if (period === 'all') {
      const oldest = usage.daily[usage.daily.length - 1]?.day ?? usage.today.day
      const span = Math.max(
        7,
        Math.min(
          90,
          Math.round(
            (Date.parse(`${usage.today.day}T00:00:00Z`) - Date.parse(`${oldest}T00:00:00Z`)) / 86_400_000,
          ) + 1,
        ),
      )
      return span
    }
    return periodDays(period) ?? 30
  }, [period, usage])

  const series = useMemo(
    () => (usage ? buildSeries(usage.daily, usage.today.day, seriesDays) : []),
    [usage, seriesDays],
  )

  const windowDays = useMemo(
    () => (usage ? filterDailyByPeriod(usage.daily, usage.today.day, period) : []),
    [usage, period],
  )

  const windowCounts = useMemo(() => {
    if (!usage) return null
    if (period === 'today') return usage.today
    if (period === 'all') return usage.total
    return sumDaily(windowDays)
  }, [usage, period, windowDays])

  const focus: Counts = inspectDay ?? windowCounts ?? {
    input_tokens: 0,
    output_tokens: 0,
    calls: 0,
    unreported_calls: 0,
  }
  const focusSplit = splitPercent(focus.input_tokens, focus.output_tokens)
  const unreported = focus.unreported_calls
  const story = usage && windowCounts && !inspectDay
    ? usageStory(tokens(windowCounts), tokens(usage.total), series, period, u)
    : null
  const channels = [...(usage?.channels ?? [])].sort((a, b) => {
    const legacyRank = (id: string) => (id === '_legacy' ? 1 : 0)
    const rank = legacyRank(a.id) - legacyRank(b.id)
    if (rank !== 0) return rank
    return tokens(b) - tokens(a)
  })
  const channelTotal = channels.reduce((sum, item) => sum + tokens(item), 0)
  const hasLegacy = channels.some((item) => item.id === '_legacy')
  const hasProviderSplit = channels.some((item) => item.id !== '_legacy')
  const trendTitle = period === 'all' ? u.recentAll : u.recent(seriesDays)
  const emptyTitle = period === 'all' ? u.emptyRecentAll : u.emptyRecent(seriesDays)
  const focusLabel = inspectDay
    ? inspectDay.isToday
      ? u.today
      : inspectDay.day
    : u.windowConfirmed

  return (
    <div className="app usage-app">
      <header className="topbar usage-topbar">
        <div className="brand">
          <BrandMark />
          <div className="brand-text">
            <h1>{u.title}</h1>
          </div>
        </div>
        <div className="toolbar">
          <button type="button" className="btn" onClick={onBack} data-testid="usage-back">
            {app.backWorkbench}
          </button>
        </div>
      </header>

      <main className="usage-page" aria-busy={loading}>
        <div className="usage-toolbar">
          <nav className="usage-periods" role="group" aria-label={u.periodAria}>
            {USAGE_PERIODS.map((item) => (
              <button
                key={item}
                type="button"
                className={'usage-period' + (period === item ? ' is-active' : '')}
                aria-pressed={period === item}
                data-testid={`usage-period-${item}`}
                onClick={() => setPeriod(item)}
              >
                {periodLabel(item, u)}
              </button>
            ))}
          </nav>
          <div className="usage-actions">
            {updatedAt && <span className="usage-stamp">{u.updated(clockTime(updatedAt))}</span>}
            <button
              type="button"
              className="usage-refresh"
              disabled={loading}
              onClick={() => setRefresh((value) => value + 1)}
              data-testid="usage-refresh"
            >
              {loading ? u.reading : u.refresh}
            </button>
          </div>
        </div>

        <p className="usage-scope">{u.lead}</p>

        {error && usage && (
          <p className="usage-banner" role="alert" data-testid="usage-stale">
            {u.refreshFail(updatedAt ? clockTime(updatedAt) : u.last)}
          </p>
        )}

        {!usage && loading && <UsageSkeleton />}

        {!usage && !loading && error && (
          <div className="usage-error" role="alert" data-testid="usage-error">
            <strong>{u.readFail}</strong>
            <p>{u.readFailHint}</p>
            <button type="button" className="btn" onClick={() => setRefresh((value) => value + 1)}>
              {u.retry}
            </button>
          </div>
        )}

        {usage && windowCounts && (
          <>
            <section
              className={'usage-ledger' + (inspectDay ? ' is-scrubbing' : '')}
              data-testid="usage-stage"
              aria-label={u.overview}
            >
              <p className="usage-ledger-kicker" data-testid="usage-hero">
                {focusLabel}
                {inspectDay ? <span className="usage-scrub-tag">{u.scrubbing}</span> : null}
              </p>
              <p className="usage-ledger-total" data-testid="usage-today">
                <span className="usage-ledger-figure">{number(tokens(focus))}</span>
                <span className="usage-ledger-unit">tokens</span>
              </p>

              <p className="usage-ledger-line">
                <span>
                  {focus.calls > 0 ? u.calls(number(focus.calls)) : u.noCallsToday}
                </span>
                {focusSplit && (
                  <>
                    <i aria-hidden="true">·</i>
                    <span>
                      {u.input} {focusSplit.inputPct}%
                    </span>
                    <i aria-hidden="true">·</i>
                    <span>
                      {u.output} {focusSplit.outputPct}%
                    </span>
                  </>
                )}
                {unreported > 0 && (
                  <>
                    <i aria-hidden="true">·</i>
                    <span className="is-warn">{u.unreportedCalls(number(unreported))}</span>
                  </>
                )}
                {!inspectDay && (
                  <>
                    <i aria-hidden="true">·</i>
                    <span>
                      {u.lifetimeConfirmed} {number(tokens(usage.total))}
                    </span>
                  </>
                )}
              </p>

              {/* 创新：墨河 — 输入/输出连成一条纸上墨迹 */}
              <div
                className="usage-ink-river"
                role="img"
                aria-label={
                  focusSplit
                    ? `${u.input} ${focusSplit.inputPct}%, ${u.output} ${focusSplit.outputPct}%`
                    : u.overview
                }
                data-testid="usage-ink-river"
              >
                <span
                  className="usage-ink-river-in"
                  style={{ width: `${focusSplit?.inputPct ?? 50}%` }}
                />
                <span
                  className="usage-ink-river-out"
                  style={{ width: `${focusSplit?.outputPct ?? 50}%` }}
                />
              </div>
              <div className="usage-ink-river-meta">
                <span>
                  <i className="usage-dot" aria-hidden="true" />
                  {u.input} <b>{number(focus.input_tokens)}</b>
                </span>
                <span>
                  <i className="usage-dot usage-dot-out" aria-hidden="true" />
                  {u.output} <b>{number(focus.output_tokens)}</b>
                </span>
              </div>

              {story && (
                <p className="usage-insight" data-testid="usage-insight">
                  {story}
                </p>
              )}
              {series.some((d) => tokens(d) > 0) && (
                <p className="usage-scrub-hint">{u.scrubHint}</p>
              )}
            </section>

            {unreported > 0 && !inspectDay && <p className="usage-footnote">{u.note}</p>}

            <section className="usage-block" aria-labelledby="usage-trend-title">
              <div className="usage-block-head">
                <div>
                  <h2 id="usage-trend-title">{trendTitle}</h2>
                </div>
                <div className="usage-legend">
                  <span>
                    <i className="legend-swatch legend-in" aria-hidden="true" />
                    {u.input}
                  </span>
                  <span>
                    <i className="legend-swatch legend-out" aria-hidden="true" />
                    {u.output}
                  </span>
                </div>
              </div>
              {tokens(windowCounts) > 0 || series.some((d) => tokens(d) > 0) ? (
                <UsageFlatChart series={series} onInspect={setInspectDay} />
              ) : (
                <div className="usage-empty" data-testid="usage-empty">
                  <strong>{emptyTitle}</strong>
                  <p>{u.emptyHint}</p>
                </div>
              )}
            </section>

            {channels.length > 0 && channelTotal > 0 && (
              <section className="usage-block" aria-labelledby="usage-channel-title">
                <div className="usage-block-head">
                  <div>
                    <h2 id="usage-channel-title">{u.byChannel}</h2>
                    <p className="usage-story">
                      {hasProviderSplit ? `${u.splitReady} · ${u.byChannelHint}` : u.byChannelHint}
                    </p>
                  </div>
                </div>
                {hasLegacy && (
                  <p className="usage-channel-note" data-testid="usage-legacy-note">
                    {u.legacyHint}
                  </p>
                )}
                <div className="usage-mix" aria-hidden="true">
                  {channels.map((channel, index) => {
                    const amount = tokens(channel)
                    if (amount <= 0) return null
                    return (
                      <span
                        key={channel.id}
                        className={'usage-mix-slice tone-' + (index % 5)}
                        style={{ flexGrow: Math.max((amount / channelTotal) * 100, 1.5) }}
                      />
                    )
                  })}
                </div>
                <div className="usage-channel-list is-multi" data-testid="usage-channels">
                  {channels.map((channel) => (
                    <ChannelRow
                      key={channel.id}
                      channel={channel}
                      totalTokens={channelTotal}
                      copy={u}
                    />
                  ))}
                </div>
              </section>
            )}

            {windowDays.length > 0 && (
              <section className="usage-block" aria-labelledby="usage-detail-title">
                <div className="usage-block-head">
                  <h2 id="usage-detail-title">{u.daily}</h2>
                  <span className="usage-hint">
                    <span className="usage-hint-wide">{u.wideHint}</span>
                    <span className="usage-hint-narrow">{u.narrowHint}</span>
                  </span>
                </div>
                <div className="usage-table-wrap">
                  <table className="usage-table">
                    <thead>
                      <tr>
                        <th scope="col">{u.date}</th>
                        <th scope="col">{u.input}</th>
                        <th scope="col">{u.output}</th>
                        <th scope="col">{u.total}</th>
                        <th scope="col">{u.requests}</th>
                        <th scope="col">{u.missing}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {windowDays.map((day) => (
                        <tr
                          key={day.day}
                          className={day.day === usage.today.day ? 'is-today' : undefined}
                        >
                          <th scope="row">
                            {day.day}
                            {day.day === usage.today.day && (
                              <span className="usage-today-tag">{u.today}</span>
                            )}
                          </th>
                          <td>{number(day.input_tokens)}</td>
                          <td>{number(day.output_tokens)}</td>
                          <td className="is-strong">{number(tokens(day))}</td>
                          <td>{number(day.calls)}</td>
                          <td className={day.unreported_calls > 0 ? 'is-warn' : 'is-dim'}>
                            {number(day.unreported_calls)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  )
}

function ChannelRow({
  channel,
  totalTokens,
  copy,
}: {
  channel: UsageChannel
  totalTokens: number
  copy: AppCopy['usage']
}) {
  const amount = tokens(channel)
  const sharePct = totalTokens > 0 ? (amount / totalTokens) * 100 : 0
  const shareLabel =
    totalTokens <= 0 || amount <= 0
      ? ''
      : sharePct < 1
        ? `<1%`
        : `${Math.min(100, Math.round(sharePct))}%`
  const models = (channel.models ?? []).filter((item) => item.model || tokens(item) > 0 || item.calls > 0)
  const legacy = channel.id === '_legacy'
  const iconId = legacy ? 'custom' : inferProviderIconId(channel.id, channel.name)

  return (
    <article className={'usage-channel-row' + (legacy ? ' is-legacy' : '')}>
      <div className="usage-channel-identity">
        <div className="usage-channel-badge" aria-hidden="true">
          <ProviderIcon id={iconId} size={20} />
        </div>
        <div>
          <strong>{legacy ? copy.legacyChannel : channel.name}</strong>
          {!legacy && channel.id && channel.id !== channel.name && (
            <span className="usage-channel-id">{channel.id}</span>
          )}
        </div>
      </div>
      <div className="usage-channel-stats">
        <b>{number(amount)}</b>
        <span>
          {shareLabel}
          {shareLabel ? ' · ' : ''}
          {copy.calls(number(channel.calls))}
        </span>
      </div>
      {models.length > 0 && (
        <ul className="usage-channel-models">
          {models.map((item) => (
            <li key={item.model || '_blank'}>
              <span>{item.model || copy.noModelLabel}</span>
              <em>{number(tokens(item))}</em>
            </li>
          ))}
        </ul>
      )}
    </article>
  )
}

function UsageSkeleton() {
  return (
    <div className="usage-skeleton" aria-hidden="true">
      <div className="sk-ledger" />
      <div className="sk-block" />
    </div>
  )
}
