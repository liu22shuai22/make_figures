import { useEffect, useId, useRef, useState } from 'react'
import type { Locale } from '../locale'
import { useLocale } from '../LocaleContext'
import { resolveApp } from '../localeBundles'

interface Props {
  /** 不传则用全局 LocaleContext（整站同一套语言） */
  locale?: Locale
  onChange?: (locale: Locale) => void
  /** 顶栏 Magpie 式：只显示地球图标 */
  compact?: boolean
}

function localeOptions(shell: ReturnType<typeof resolveApp>['shell']): { id: Locale; label: string }[] {
  return [
    { id: 'zh', label: shell.localeZh },
    { id: 'zh-Hant', label: shell.localeZhHant },
    { id: 'ja', label: shell.localeJa },
    { id: 'en', label: shell.localeEn },
  ]
}

function GlobeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a14 14 0 0 1 0 18" />
      <path d="M12 3a14 14 0 0 0 0 18" />
    </svg>
  )
}

function ChevronIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

/** 只放在欢迎页顶栏；改的是整站 locale，其他页不重复放开关 */
export default function LanguageToggle({ locale: localeProp, onChange, compact = false }: Props) {
  const ctx = useLocale()
  const locale = localeProp ?? ctx.locale
  const change = onChange ?? ctx.setLocale
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const shell = resolveApp(locale).shell
  const label = shell.language
  const options = localeOptions(shell)
  const currentLabel = options.find((item) => item.id === locale)?.label ?? options[0].label

  useEffect(() => {
    if (!open) return
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const pick = (next: Locale) => {
    change(next)
    setOpen(false)
  }

  return (
    <div className={'lang-toggle' + (open ? ' is-open' : '') + (compact ? ' is-compact' : '')} ref={rootRef}>
      <button
        type="button"
        className="lang-toggle-trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
        data-testid="lang-toggle"
      >
        <GlobeIcon />
        {!compact && <span className="lang-toggle-label">{currentLabel}</span>}
        {!compact && <ChevronIcon />}
      </button>
      {open && (
        <ul className="lang-toggle-menu" id={menuId} role="listbox" aria-label={label}>
          {options.map((item) => (
            <li key={item.id} role="option" aria-selected={locale === item.id}>
              <button
                type="button"
                className={'lang-toggle-option' + (locale === item.id ? ' is-active' : '')}
                onClick={() => pick(item.id)}
                data-testid={`lang-${item.id}`}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
