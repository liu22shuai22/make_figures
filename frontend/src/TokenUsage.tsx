import { invalidateSession, loadSession } from './auth'
import { useEffect, useMemo, useState } from 'react'
import BrandMark from './components/BrandMark'
import ProviderIcon from './components/ProviderIcon'
import UsageFlatChart from './components/UsageFlatChart'
import UsageMeter from './components/UsageMeter'
import { buildSeries, clockTime, number, tokens, type Usage, type UsageChannel } from './usage'
import { useLocale } from './LocaleContext'
import type { AppCopy } from './appLocale'

interface Props {
  onBack: () => void
}

const WINDOW_DAYS = 30

function splitPercent(input: number, output: number) {
  const whole = input + output
  if (whole <= 0) return null
  const inputPct = Math.round((input / whole) * 100)
  return { inputPct, outputPct: 100 - inputPct }
}

function usageStory(usage: Usage, series: ReturnType<typeof buildSeries>, u: AppCopy['usage']) {
  const todayTotal = tokens(usage.today)
  const all = tokens(usage.total)
  if (all <= 0 || todayTotal <= 0) return null
  const share = Math.max(1, Math.round((todayTotal / all) * 100))
  const peak = Math.max(...series.map((day) => tokens(day)))
  if (todayTotal >= peak) return u.peakStory(WINDOW_DAYS, share)
  return u.shareStory(share)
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

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(false)
    void (async () => {
      try {
        const token = loadSession()?.token
        const response = await fetch('/api/usage', {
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

  const series = useMemo(
    () => (usage ? buildSeries(usage.daily, usage.today.day, WINDOW_DAYS) : []),
    [usage],
  )

  const unreported = usage?.total.unreported_calls ?? 0
  const hasCalls = (usage?.total.calls ?? 0) > 0
  const seriesUnreported = series.some((day) => day.unreported_calls > 0)
  const todaySplit = usage ? splitPercent(usage.today.input_tokens, usage.today.output_tokens) : null
  const story = usage ? usageStory(usage, series, u) : null
  const peakTokens = series.length > 0 ? Math.max(...series.map((day) => tokens(day))) : 0
  const channels = [...(usage?.channels ?? [])].sort((a, b) => {
    const legacyRank = (id: string) => (id === '_legacy' ? 1 : 0)
    const rank = legacyRank(a.id) - legacyRank(b.id)
    if (rank !== 0) return rank
    return tokens(b) - tokens(a)
  })
  const channelWindowTokens = channels.reduce((sum, item) => sum + tokens(item), 0)
  const hasLegacy = channels.some((item) => item.id === '_legacy')
  const hasProviderSplit = channels.some((item) => item.id !== '_legacy')

  return (
    <div className="app">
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
        <div className="usage-bar">
          <p className="usage-scope">{u.lead}</p>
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

        {usage && (
          <>
            {story && (
              <p className="usage-insight usage-insight-quiet" data-testid="usage-insight">
                {story}
              </p>
            )}

            <UsageMeter
              todayInput={usage.today.input_tokens}
              todayOutput={usage.today.output_tokens}
              totalInput={usage.total.input_tokens}
              totalOutput={usage.total.output_tokens}
              todayCalls={usage.today.calls}
              todayUnreported={usage.today.unreported_calls}
              peakTokens={peakTokens}
              surgeKey={refresh}
              inputPct={todaySplit?.inputPct ?? null}
              outputPct={todaySplit?.outputPct ?? null}
            />

            {unreported > 0 && <p className="usage-footnote">{u.note}</p>}

            {hasCalls && (
              <section
                className={'usage-section usage-channel-section' + (hasProviderSplit ? ' is-split' : '')}
                aria-labelledby="usage-channel-title"
              >
                <div className="usage-section-head">
                  <div>
                    <h2 id="usage-channel-title">{u.byChannel}</h2>
                    <p className="usage-story">
                      {hasProviderSplit ? u.splitReady + ' · ' + u.byChannelHint : u.byChannelHint}
                    </p>
                  </div>
                </div>
                {hasLegacy && (
                  <p className="usage-channel-note" data-testid="usage-legacy-note">
                    {u.legacyHint}
                  </p>
                )}
                <div
                  className={'usage-channel-list' + (channels.length > 1 ? ' is-multi' : '')}
                  data-testid="usage-channels"
                >
                  {channels.map((channel) => (
                    <ChannelBranch
                      key={channel.id}
                      channel={channel}
                      totalTokens={channelWindowTokens}
                      copy={u}
                    />
                  ))}
                </div>
              </section>
            )}

            <section className="usage-section" aria-labelledby="usage-trend-title">
              <div className="usage-section-head">
                <div>
                  <h2 id="usage-trend-title">{u.recent(WINDOW_DAYS)}</h2>
                  <p className="usage-story">{u.story}</p>
                </div>
                {hasCalls && (
                  <div className="usage-legend">
                    <span>
                      <i className="legend-swatch legend-in" aria-hidden="true" />
                      {u.input}
                    </span>
                    <span>
                      <i className="legend-swatch legend-out" aria-hidden="true" />
                      {u.output}
                    </span>
                    {seriesUnreported && (
                      <span>
                        <i className="legend-swatch legend-missing" aria-hidden="true" />
                        {u.missing}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {hasCalls ? (
                <UsageFlatChart series={series} />
              ) : (
                <div className="usage-empty" data-testid="usage-empty">
                  <strong>{u.emptyRecent(WINDOW_DAYS)}</strong>
                  <p>{u.emptyHint}</p>
                </div>
              )}
            </section>

            {usage.daily.length > 0 && (
              <section className="usage-section" aria-labelledby="usage-detail-title">
                <div className="usage-section-head">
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
                      {usage.daily.map((day) => (
                        <tr key={day.day} className={day.day === usage.today.day ? 'is-today' : undefined}>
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

function ChannelBranch({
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
        ? `<1% ${copy.channelShare}`
        : `${Math.min(100, Math.round(sharePct))}% ${copy.channelShare}`
  const barWidth = totalTokens > 0 ? Math.max(sharePct, amount > 0 ? 3 : 0) : 0
  const inShareOfBar = amount > 0 ? (channel.input_tokens / amount) * 100 : 100
  const models = (channel.models ?? []).filter((item) => item.model || tokens(item) > 0 || item.calls > 0)
  const legacy = channel.id === '_legacy'
  const iconId = legacy ? 'custom' : inferProviderIconId(channel.id, channel.name)

  return (
    <article className={'usage-channel-branch' + (legacy ? ' is-legacy' : '')}>
      <header className="usage-channel-head">
        <div className="usage-channel-identity">
          <div className="usage-channel-badge" aria-hidden="true">
            <ProviderIcon id={iconId} size={22} />
          </div>
          <div>
            <p className="usage-label">{copy.channel}</p>
            <strong>{legacy ? copy.legacyChannel : channel.name}</strong>
            {!legacy && channel.id && channel.id !== channel.name && (
              <span className="usage-channel-id">{channel.id}</span>
            )}
          </div>
        </div>
        <div className="usage-channel-stats">
          <b>{number(amount)}</b>
          <span>
            {copy.calls(number(channel.calls))}
            {shareLabel ? ` · ${shareLabel}` : ''}
          </span>
        </div>
      </header>
      <div className="usage-channel-pipe" aria-hidden="true">
        <span className="usage-channel-pipe-fill" style={{ width: `${Math.min(100, barWidth)}%` }}>
          <i className="is-in" style={{ width: `${inShareOfBar}%` }} />
          <i className="is-out" style={{ width: `${100 - inShareOfBar}%` }} />
        </span>
      </div>
      <p className="usage-split">
        <span>
          <i className="usage-dot" aria-hidden="true" />
          {copy.input} <b>{number(channel.input_tokens)}</b>
        </span>
        <span>
          <i className="usage-dot usage-dot-out" aria-hidden="true" />
          {copy.output} <b>{number(channel.output_tokens)}</b>
        </span>
      </p>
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
      <div className="sk-meter" />
      <div className="sk-block" />
    </div>
  )
}
