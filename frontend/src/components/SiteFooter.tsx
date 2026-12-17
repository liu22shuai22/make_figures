import { REPO_URL } from '../site'

const FEEDBACK_URL = `${REPO_URL}/issues`
const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`

interface SiteFooterProps {
  brandName: string
  onQuickStart: () => void
  onWorkbench: () => void
  quickStartLabel: string
  workbenchLabel: string
  feedbackLabel: string
  licenseLabel: string
  legalNote: string
  navLabel: string
}

/**
 * 欢迎页极简页脚：一行链接 + 一行版权与说明（参考 Magpie 式排版）。
 */
export default function SiteFooter({
  brandName,
  onQuickStart,
  onWorkbench,
  quickStartLabel,
  workbenchLabel,
  feedbackLabel,
  licenseLabel,
  legalNote,
  navLabel,
}: SiteFooterProps) {
  const year = new Date().getFullYear()
  return (
    <footer className="welcome-foot welcome-foot-minimal" data-reveal>
      <div className="foot-dock-veil" aria-hidden="true" />
      <div className="foot-inner foot-inner-minimal">
        <nav className="foot-link-row" aria-label={navLabel}>
          <button type="button" className="foot-link" onClick={onQuickStart}>
            {quickStartLabel}
          </button>
          <button type="button" className="foot-link" onClick={onWorkbench}>
            {workbenchLabel}
          </button>
          <a className="foot-link" href={REPO_URL} target="_blank" rel="noreferrer noopener">
            GitHub
          </a>
          <a className="foot-link" href={FEEDBACK_URL} target="_blank" rel="noreferrer noopener">
            {feedbackLabel}
          </a>
        </nav>
        <p className="foot-meta-row">
          <span>
            © {year} {brandName}
          </span>
          <span className="foot-meta-sep" aria-hidden="true">
            ·
          </span>
          <a className="foot-link foot-link-inline" href={LICENSE_URL} target="_blank" rel="noreferrer noopener">
            {licenseLabel}
          </a>
          <span className="foot-meta-sep" aria-hidden="true">
            ·
          </span>
          <span>{legalNote}</span>
        </p>
      </div>
    </footer>
  )
}