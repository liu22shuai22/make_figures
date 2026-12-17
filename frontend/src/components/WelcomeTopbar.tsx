import type { Locale, WelcomeCopy } from '../locale'
import type { Theme } from '../theme'
import BrandMark from './BrandMark'
import LanguageToggle from './LanguageToggle'
import ThemeToggle from './ThemeToggle'
import AccountMenu from './AccountMenu'
import { DOCS_URL, RELEASES_URL, REPO_URL } from '../site'

type NavItem = WelcomeCopy['topNav'][number]

interface WelcomeTopbarProps {
  locale: Locale
  setLocale: (locale: Locale) => void
  theme: Theme
  onToggleTheme: () => void
  brandName: string
  brandSub: string
  githubLabel: string
  loginLabel: string
  logoutLabel: string
  signedInLabel: string
  apiPlatformLabel: string
  workbenchLabel: string
  navLabel: string
  nav: NavItem[]
  username: string | null
  onLogin: () => void
  onLogout: () => void
  onOpenApiPlatform?: () => void
  onWorkbench: () => void
}

const EXTERNAL: Record<string, string> = {
  docs: DOCS_URL,
  releases: RELEASES_URL,
}

function scrollToTarget(id: string) {
  const node = document.getElementById(id)
  if (!node) return
  node.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

export default function WelcomeTopbar({
  locale,
  setLocale,
  theme,
  onToggleTheme,
  brandName,
  githubLabel,
  loginLabel,
  logoutLabel,
  signedInLabel,
  apiPlatformLabel,
  brandSub,
  workbenchLabel,
  navLabel,
  nav,
  username,
  onLogin,
  onLogout,
  onOpenApiPlatform,
  onWorkbench,
}: WelcomeTopbarProps) {
  return (
    <header className="welcome-top">
      <div className="welcome-top-bar">
        <div className="brand top-brand">
          <BrandMark />
          <div className="brand-text">
            <strong className="welcome-brand">{brandName}</strong>
            <span className="welcome-brand-sub">{brandSub}</span>
          </div>
        </div>

        <nav className="top-nav" aria-label={navLabel}>
          {nav.map((item) => {
            const external = EXTERNAL[item.target]
            if (external) {
              return (
                <a
                  key={item.target}
                  className="top-nav-link"
                  href={external}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  {item.label}
                </a>
              )
            }
            return (
              <button
                key={item.target}
                type="button"
                className="top-nav-link"
                onClick={() => scrollToTarget(item.target)}
              >
                {item.label}
              </button>
            )
          })}
        </nav>

        <div className="top-util top-actions">
          <div className="top-tools">
            <LanguageToggle locale={locale} onChange={setLocale} compact />
            <a
              className="icon-ghost"
              href={REPO_URL}
              target="_blank"
              rel="noreferrer noopener"
              aria-label={githubLabel}
              title={githubLabel}
              data-testid="github-link"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 .5A11.5 11.5 0 0 0 .5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.55v-2.1c-3.2.7-3.87-1.36-3.87-1.36-.53-1.33-1.29-1.69-1.29-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.7 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11 11 0 0 1 5.79 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.12 3.05.74.81 1.18 1.84 1.18 3.1 0 4.43-2.69 5.41-5.26 5.7.41.36.78 1.06.78 2.14v3.17c0 .3.21.66.8.55A11.5 11.5 0 0 0 23.5 12A11.5 11.5 0 0 0 12 .5Z" />
              </svg>
            </a>
            <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          </div>
          <div className="top-session">
            {username ? (
              <AccountMenu
                username={username}
                onLogout={onLogout}
                onOpenApiPlatform={onOpenApiPlatform}
                apiPlatformLabel={apiPlatformLabel}
                logoutLabel={logoutLabel}
                signedInLabel={signedInLabel}
              />
            ) : (
              <button type="button" className="btn btn-ghost" onClick={onLogin} data-testid="login-entry">
                {loginLabel}
              </button>
            )}
            <button type="button" className="btn btn-ghost top-go" onClick={onWorkbench} data-testid="enter-workbench">
              {workbenchLabel}
            </button>
          </div>
        </div>
      </div>
    </header>
  )
}