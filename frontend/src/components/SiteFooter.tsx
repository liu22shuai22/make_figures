import BrandMark from './BrandMark'
import { REPO_URL } from '../site'

interface TrustItem {
  label: string
  hint: string
}

interface SiteFooterProps {
  /** 「首页」链接；不传则不显示 */
  onHome?: () => void
  /** 「工作台」链接；不传则不显示 */
  onWorkbench?: () => void
  brandName?: string
  badge?: string
  tagline?: string
  navLabel?: string
  homeLabel?: string
  workbenchLabel?: string
  freeLabel?: string
  /** 本机可信信号 */
  trust?: TrustItem[]
  trustLabel?: string
}

/**
 * 欢迎页页脚：品牌落款 + 一行本机可信信号 + 少量真链接。
 */
export default function SiteFooter({
  onHome,
  onWorkbench,
  brandName = 'Semantic Sand',
  badge = '公测',
  tagline = '自然语言凝成可编辑的结构',
  navLabel = '页脚导航',
  homeLabel = '首页',
  workbenchLabel = '工作台',
  freeLabel = '免费使用',
  trust = [],
  trustLabel = '数据去向',
}: SiteFooterProps) {
  const year = new Date().getFullYear()
  return (
    <footer className="welcome-foot" data-reveal>
      <div className="foot-grain" aria-hidden="true" />
      <div className="foot-inner">
        <div className="foot-grid">
          <div className="foot-brand">
            <BrandMark size={32} className="foot-mark" />
            <div className="foot-brand-text">
              <div className="foot-brand-row">
                <strong>{brandName}</strong>
                <span className="foot-badge">{badge}</span>
              </div>
              <p>{tagline}</p>
            </div>
          </div>
          <nav className="foot-nav" aria-label={navLabel}>
            {onHome && (
              <button type="button" className="link-btn" onClick={onHome}>
                {homeLabel}
              </button>
            )}
            {onWorkbench && (
              <button type="button" className="link-btn" onClick={onWorkbench}>
                {workbenchLabel}
              </button>
            )}
            <a className="link-btn" href={REPO_URL} target="_blank" rel="noreferrer noopener">
              GitHub
            </a>
          </nav>
        </div>

        <div className="foot-rail">
          {trust.length > 0 && (
            <ul className="foot-trust" aria-label={trustLabel}>
              {trust.map((item, index) => (
                <li key={item.label} className="foot-trust-item" title={item.hint}>
                  <span className="foot-trust-dot" aria-hidden="true" data-i={index} />
                  <span className="foot-trust-label">{item.label}</span>
                  <span className="foot-trust-hint">{item.hint}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="foot-copy">
            <span>
              © {year} {brandName}
            </span>
            <span className="foot-copy-sep" aria-hidden="true" />
            <span>{freeLabel}</span>
          </p>
        </div>
      </div>
    </footer>
  )
}
