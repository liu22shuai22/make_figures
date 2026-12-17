import { useEffect, useState } from 'react'
import { submitDiscovery } from '../api'
import { DISCOVERY_STORAGE_KEY, readDiscoveryClientId } from '../brandStorage'
import { useLocale } from '../LocaleContext'

type DiscoveryRecord = { channel?: string; dismissed?: boolean; at: string }

function readDiscovery(): DiscoveryRecord | null {
  try {
    const raw = window.localStorage.getItem(DISCOVERY_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as DiscoveryRecord
    if (!parsed || typeof parsed !== 'object') return null
    return parsed
  } catch {
    return null
  }
}

function writeDiscovery(next: DiscoveryRecord) {
  try {
    window.localStorage.setItem(DISCOVERY_STORAGE_KEY, JSON.stringify(next))
  } catch {
    /* 隐私模式忽略 */
  }
}

function DiscoveryAvatar() {
  return (
    <svg className="discovery-avatar" width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <circle cx="16" cy="16" r="15" stroke="currentColor" strokeWidth="1.2" opacity="0.35" />
      <circle cx="16" cy="13" r="4.2" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 26c1.6-3.8 4.8-6 8-6s6.4 2.2 8 6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M11 12.5h4.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M20 12.5h1.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      <rect x="10" y="11.8" width="5.5" height="2.6" rx="0.8" stroke="currentColor" strokeWidth="1.1" />
      <path d="M18 8.5c0-2 1.2-3 2.8-2.2" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  )
}

function ChannelIcon({ id }: { id: string }) {
  switch (id) {
    case 'bilibili':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="6" width="18" height="14" rx="3" fill="#00a1d6" />
          <text x="7" y="16" fill="#fff" fontSize="8" fontWeight="700" fontFamily="system-ui,sans-serif">
            TV
          </text>
        </svg>
      )
    case 'douyin':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M14 3v9.2a3.8 3.8 0 1 1-2.7-3.65V8.2a6 6 0 1 0 6 6V3h2.7z"
            fill="currentColor"
          />
        </svg>
      )
    case 'xiaohongshu':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="4" fill="#ff2442" />
          <text x="6.5" y="15" fill="#fff" fontSize="7" fontWeight="700" fontFamily="system-ui,sans-serif">
            书
          </text>
        </svg>
      )
    case 'wechat':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M8.5 4C5.5 4 3 6 3 8.5c0 1.4.7 2.6 1.8 3.4L4 14l2.4-.8c.7.2 1.4.3 2.1.3 3 0 5.5-2 5.5-4.5S11.5 4 8.5 4zm11 3c2.5 0 4.5 1.6 4.5 3.7 0 2-2 3.6-4.5 3.6-.6 0-1.2-.1-1.7-.3L16 16l1.3-1.6c.8-.7 1.2-1.6 1.2-2.6C18.5 8.6 16.5 7 13.5 7z"
            fill="#07c160"
          />
        </svg>
      )
    case 'youtube':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="2" y="6" width="20" height="12" rx="4" fill="#ff0000" />
          <path d="M11 9.5v5l4.5-2.5L11 9.5z" fill="#fff" />
        </svg>
      )
    case 'x':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M5 5l14 14M19 5 5 19"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      )
    case 'github':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 .5A11.5 11.5 0 0 0 .5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.55v-2.1c-3.2.7-3.87-1.36-3.87-1.36-.53-1.33-1.29-1.69-1.29-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.79 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.12 3.05.74.81 1.18 1.84 1.18 3.1 0 4.43-2.69 5.41-5.26 5.7.41.36.78 1.06.78 2.14v3.17c0 .3.21.66.8.55A11.5 11.5 0 0 0 23.5 12A11.5 11.5 0 0 0 12 .5Z" />
        </svg>
      )
    case 'ai':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 3l1.4 4.2L17.5 9 13.4 10.8 12 15l-1.4-4.2L6.5 9l4.1-1.8L12 3zM5 17l.7 2.1L7.8 20l-2.1.9L5 23l-.7-2.1L2.2 20l2.1-.9L5 17zm14 0l.7 2.1 2.1.9-2.1.9-.7 2.1-.7-2.1-2.1-.9 2.1-.9.7-2.1z"
            fill="#f59e0b"
          />
        </svg>
      )
    case 'search':
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="5.5" stroke="#2563eb" strokeWidth="2" fill="none" />
          <path d="M15 15l5.5 5.5" stroke="#2563eb" strokeWidth="2" strokeLinecap="round" />
        </svg>
      )
    default:
      return (
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="6" cy="12" r="1.4" fill="currentColor" />
          <circle cx="12" cy="12" r="1.4" fill="currentColor" />
          <circle cx="18" cy="12" r="1.4" fill="currentColor" />
        </svg>
      )
  }
}

interface DiscoverySurveyProps {
  /** 助手面板打开时先收起，避免两层叠在一起 */
  assistantOpen: boolean
  token?: string
}

/**
 * 欢迎页右下角「如何发现我们」：localStorage 控制不再弹出；可选后端汇总（环境变量开启）。
 */
export default function DiscoverySurvey({ assistantOpen, token }: DiscoverySurveyProps) {
  const { locale, welcome: t } = useLocale()
  const d = t.discovery
  const [done, setDone] = useState(() => !!readDiscovery())
  const [delayed, setDelayed] = useState(false)

  useEffect(() => {
    if (done) return
    const id = window.setTimeout(() => setDelayed(true), 1800)
    return () => window.clearTimeout(id)
  }, [done])

  const finish = (payload: DiscoveryRecord) => {
    writeDiscovery(payload)
    setDone(true)
    submitDiscovery({
      channel: payload.channel,
      dismissed: payload.dismissed,
      locale,
      clientId: readDiscoveryClientId(),
      token,
    })
  }

  if (done || !delayed || assistantOpen) return null

  return (
    <section
      className="discovery-survey"
      aria-label={d.title}
      data-testid="discovery-survey"
    >
      <header className="discovery-head">
        <DiscoveryAvatar />
        <p className="discovery-title">{d.title}</p>
        <button
          type="button"
          className="discovery-close"
          aria-label={d.closeAria}
          onClick={() => finish({ dismissed: true, at: new Date().toISOString() })}
        >
          ×
        </button>
      </header>
      <div className="discovery-chips">
        {d.channels.map((item) => (
          <button
            key={item.id}
            type="button"
            className="discovery-chip"
            onClick={() => finish({ channel: item.id, at: new Date().toISOString() })}
          >
            <span className="discovery-chip-icon">
              <ChannelIcon id={item.id} />
            </span>
            <span>{item.label}</span>
          </button>
        ))}
      </div>
    </section>
  )
}