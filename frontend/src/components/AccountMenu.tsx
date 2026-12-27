import { useId, useRef, useState } from 'react'
import { useLocale } from '../LocaleContext'

interface AccountMenuProps {
  username: string
  onLogout: () => void
  /** 打开 API 平台；不传则不显示该项 */
  onOpenApiPlatform?: () => void
  apiPlatformLabel?: string
  /** 默认「退出登录」；欢迎页英文态传入 Sign out */
  logoutLabel?: string
  /** 默认「已登录」；用于 title 前缀 */
  signedInLabel?: string
}

function PersonIcon() {
  return (
    <svg className="user-chip-mark" width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="8.2" r="4.2" stroke="currentColor" strokeWidth="1.8" />
      <path d="M4.5 20c1.3-3.6 4.1-5.4 7.5-5.4S18.2 16.4 19.5 20" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

function ApiPlatformIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M7 8.5h10M7 12h10M7 15.5h6"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <rect x="3.5" y="4.5" width="17" height="15" rx="3" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  )
}

function LogoutIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M10 7.5V6.2A2.2 2.2 0 0 1 12.2 4h5.6A2.2 2.2 0 0 1 20 6.2v11.6A2.2 2.2 0 0 1 17.8 20h-5.6A2.2 2.2 0 0 1 10 17.8v-1.3"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M4 12h10.5M11.5 8.5 15 12l-3.5 3.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** 已登录顶栏的账户卡片。 */
export default function AccountMenu({
  username,
  onLogout,
  onOpenApiPlatform,
  apiPlatformLabel,
  logoutLabel,
  signedInLabel,
}: AccountMenuProps) {
  const { app } = useLocale()
  const apiLabel = apiPlatformLabel ?? app.apiPlatform
  const logout = logoutLabel ?? app.logout
  const signedIn = signedInLabel ?? app.signedIn
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()

  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }

  return (
    <div
      className="account-menu"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          close()
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="user-chip user-chip-btn"
        title={`${signedIn}：${username}`}
        data-testid="user-chip"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((previous) => !previous)}
      >
        <PersonIcon />
        <span className="user-chip-name">{username}</span>
        <svg className="user-chip-caret" width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          <path d="M2.2 3.8 5 6.5 7.8 3.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div id={panelId} className="account-menu-panel" role="menu">
          <div className="account-card-head">
            <span className="account-initial" aria-hidden="true">
              {username.trim().slice(0, 1).toLocaleUpperCase()}
            </span>
            <span className="account-id">
              <strong>{username}</strong>
              <em>{signedIn}</em>
            </span>
          </div>
          <div className="account-menu-list">
            {onOpenApiPlatform && (
              <button
                type="button"
                role="menuitem"
                className="account-menu-item"
                data-testid="account-api-platform"
                onClick={() => {
                  setOpen(false)
                  onOpenApiPlatform()
                }}
              >
                <ApiPlatformIcon />
                <span>{apiLabel}</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className="account-menu-item account-menu-item-logout"
              data-testid="logout"
              onClick={() => {
                setOpen(false)
                onLogout()
              }}
            >
              <LogoutIcon />
              <span>{logout}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
