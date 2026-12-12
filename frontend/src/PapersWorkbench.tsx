import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import BrandMark from './components/BrandMark'
import DiagramKindSwitch from './components/DiagramKindSwitch'
import { useLocale } from './LocaleContext'
import type { DiagramKind } from './types'

type EditorMode = 'write' | 'preview' | 'split'

interface PaperSummary {
  id: string
  title: string
  chars: number
  updated_at: string
}

interface PaperDoc {
  id: string
  title: string
  body: string
  updated_at: string
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function previewHtml(markdown: string) {
  if (!markdown.trim()) return ''
  const blocks = markdown.replace(/\r\n/g, '\n').split(/\n{2,}/)
  return blocks.map((block) => {
    const lines = block.split('\n')
    const first = lines[0] ?? ''
    if (/^#{1,6}\s+/.test(first)) {
      const level = Math.min(6, first.match(/^#+/)?.[0].length ?? 1)
      const text = escapeHtml(first.replace(/^#{1,6}\s+/, ''))
      const rest = lines.slice(1).map((line) => escapeHtml(line)).join('<br />')
      return `<h${level}>${text}</h${level}>${rest ? `<p>${rest}</p>` : ''}`
    }
    if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
      const items = lines
        .map((line) => `<li>${escapeHtml(line.replace(/^\s*[-*]\s+/, ''))}</li>`)
        .join('')
      return `<ul>${items}</ul>`
    }
    return `<p>${lines.map((line) => escapeHtml(line)).join('<br />')}</p>`
  }).join('')
}

export default function PapersWorkbench({
  token,
  username = null,
  focusPaperId,
  focusNonce = 0,
  onHome,
  onKind,
  onFlow,
  onLogin,
  onUsage,
  onChannel,
  onBack,
}: {
  token?: string
  username?: string | null
  focusPaperId?: string
  focusNonce?: number
  onHome: () => void
  onKind: (kind: DiagramKind) => void
  onFlow: () => void
  onLogin: () => void
  onUsage: () => void
  onChannel: () => void
  onBack: () => void
}) {
  const { locale, app: t } = useLocale()
  const copy = t.assistant
  const [papers, setPapers] = useState<PaperSummary[]>([])
  const [current, setCurrent] = useState<PaperDoc | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [savedFlash, setSavedFlash] = useState(false)
  const [mode, setMode] = useState<EditorMode>('write')
  const [query, setQuery] = useState('')
  const identity = useRef(token)
  identity.current = token
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  const request = useCallback(async (path = '', method = 'GET', payload?: unknown, signal?: AbortSignal) => {
    const response = await fetch('/api/assistant/papers' + path, {
      method,
      signal,
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    })
    if (!response.ok) {
      throw new Error(response.status === 401 ? copy.skillsRelogin : copy.papersOpFailStatus(response.status))
    }
    if (method === 'DELETE') return null
    return response.json()
  }, [token, copy.skillsRelogin, copy.papersOpFailStatus])

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const data = await request('', 'GET', undefined, signal)
    if (identity.current !== token) return [] as PaperSummary[]
    const next = (data.papers || []) as PaperSummary[]
    setPapers(next)
    return next
  }, [request, token])

  const openPaper = useCallback(async (id: string) => {
    setBusy(true)
    setError('')
    try {
      const data = await request('/' + id)
      const paper = data.paper as PaperDoc
      setCurrent(paper)
      setTitle(paper.title)
      setBody(paper.body)
      setDirty(false)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : copy.papersOpFail)
    } finally {
      setBusy(false)
    }
  }, [request, copy.papersOpFail])

  useEffect(() => {
    setPapers([])
    setCurrent(null)
    setTitle('')
    setBody('')
    setDirty(false)
    setError('')
    if (!token) return
    const controller = new AbortController()
    refresh(controller.signal)
      .then((list) => {
        if (controller.signal.aborted || identity.current !== token) return
        if (!focusPaperId && list.length) void openPaper(list[0].id)
      })
      .catch((caught) => {
        if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : copy.papersOpFail)
      })
    return () => controller.abort()
  }, [token, refresh, copy.papersOpFail, focusPaperId, openPaper])

  useEffect(() => {
    if (!token || !focusPaperId) return
    void openPaper(focusPaperId)
  }, [token, focusPaperId, focusNonce, openPaper])

  useEffect(() => {
    if (!savedFlash) return
    const timer = window.setTimeout(() => setSavedFlash(false), 1800)
    return () => window.clearTimeout(timer)
  }, [savedFlash])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return papers
    return papers.filter((paper) => paper.title.toLowerCase().includes(needle))
  }, [papers, query])

  const createPaper = async () => {
    setBusy(true)
    setError('')
    try {
      const data = await request('', 'POST', { title: copy.papersUntitled, body: '' })
      await refresh()
      const paper = data.paper as PaperDoc
      setCurrent(paper)
      setTitle(paper.title)
      setBody(paper.body)
      setDirty(false)
      setMode('write')
      window.setTimeout(() => bodyRef.current?.focus(), 0)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : copy.papersOpFail)
    } finally {
      setBusy(false)
    }
  }

  const savePaper = async () => {
    if (!current || !dirty) return
    setBusy(true)
    setError('')
    try {
      const data = await request('/' + current.id, 'PUT', { title, body })
      const paper = data.paper as PaperDoc
      setCurrent(paper)
      setTitle(paper.title)
      setBody(paper.body)
      setDirty(false)
      setSavedFlash(true)
      await refresh()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : copy.papersOpFail)
    } finally {
      setBusy(false)
    }
  }

  const download = async (format: 'md' | 'docx') => {
    if (!current) return
    try {
      const response = await fetch(`/api/assistant/papers/${current.id}/export.${format}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!response.ok) throw new Error(copy.papersOpFailStatus(response.status))
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `${title || current.id}.${format === 'docx' ? 'docx' : 'md'}`
      link.click()
      URL.revokeObjectURL(url)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : copy.papersOpFail)
    }
  }

  const deletePaper = async () => {
    if (!current || !window.confirm(copy.papersDeleteConfirm)) return
    setBusy(true)
    setError('')
    try {
      await request('/' + current.id, 'DELETE')
      setCurrent(null)
      setTitle('')
      setBody('')
      setDirty(false)
      const list = await refresh()
      if (list[0]) await openPaper(list[0].id)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : copy.papersOpFail)
    } finally {
      setBusy(false)
    }
  }

  const rendered = useMemo(() => previewHtml(body), [body])
  const subtitle = locale === 'zh'
    ? '写论文、改大纲、导出 Word —— 与图工作台同一账号'
    : 'Draft papers, revise outlines, export Word — same account as diagrams'

  return (
    <div className="app papers-wb" data-testid="papers-workbench">
      <header className="topbar">
        <a
          className="brand"
          href="/"
          onClick={(event) => {
            event.preventDefault()
            onHome()
          }}
          title={t.homeTitle}
          data-testid="go-home"
        >
          <BrandMark />
          <div className="brand-text">
            <h1>{locale === 'zh' ? '文稿工作台' : 'Papers workbench'}</h1>
            <p>{subtitle}</p>
          </div>
        </a>

        <DiagramKindSwitch
          onFlow={onFlow}
          value="papers"
          onChange={onKind}
          disabled={busy}
        />

        <div className="toolbar">
          <button type="button" className="btn" onClick={onBack} data-testid="papers-back">
            {t.backWorkbench}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onChannel}>
            {t.apiPlatform}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onUsage}>
            {t.tokenUsage}
          </button>
          <button type="button" className="btn is-on" disabled title={copy.papersHint} data-testid="open-papers">
            {copy.tabPapers}
          </button>
          {!username && (
            <button type="button" className="btn btn-primary" onClick={onLogin} data-testid="login-entry">
              {t.login}
            </button>
          )}
        </div>
      </header>

      <main className="workspace papers-wb-main">
        {error ? (
          <div className="banner banner-error" role="alert">
            <div className="banner-body">
              <strong>{copy.papersOpFail}</strong>
              <p className="banner-text">{error}</p>
            </div>
            <button type="button" className="icon-btn" onClick={() => setError('')} aria-label={t.closeError}>
              ×
            </button>
          </div>
        ) : null}

        {!token ? (
          <div className="papers-wb-login panel">
            <h2>{copy.tabPapers}</h2>
            <p className="muted">{copy.papersNeedLogin}</p>
            <button type="button" className="btn btn-primary" onClick={onLogin}>{t.goLogin}</button>
          </div>
        ) : (
          <div className="papers-wb-shell">
            <aside className="panel papers-wb-side" aria-label={copy.tabPapers}>
              <div className="panel-head">
                <h2>{locale === 'zh' ? '文稿库' : 'Library'}</h2>
                <div className="panel-tools">
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void createPaper()}>
                    {copy.papersNew}
                  </button>
                </div>
              </div>
              <div className="papers-wb-side-body">
                <input
                  className="input"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={locale === 'zh' ? '搜索标题…' : 'Search titles…'}
                  aria-label={locale === 'zh' ? '搜索文稿' : 'Search papers'}
                />
                <p className="papers-wb-side-meta muted">
                  {locale === 'zh'
                    ? `${filtered.length} / ${papers.length} 篇`
                    : `${filtered.length} / ${papers.length}`}
                </p>
                {!papers.length ? <p className="muted papers-wb-empty">{copy.papersEmpty}</p> : null}
                <ul className="papers-wb-list">
                  {filtered.map((paper) => (
                    <li key={paper.id}>
                      <button
                        type="button"
                        className={'papers-wb-item' + (current?.id === paper.id ? ' is-active' : '')}
                        disabled={busy}
                        onClick={() => void openPaper(paper.id)}
                      >
                        <strong>{paper.title || copy.papersUntitled}</strong>
                        <span>
                          {paper.chars} · {paper.updated_at.slice(0, 16).replace('T', ' ')}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </aside>

            <section className="panel papers-wb-editor" aria-label={copy.papersBody}>
              {!current ? (
                <div className="papers-wb-blank">
                  <h2>{copy.tabPapers}</h2>
                  <p className="muted">{copy.papersPick}</p>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void createPaper()}>
                    {copy.papersNew}
                  </button>
                </div>
              ) : (
                <>
                  <div className="panel-head papers-wb-editor-head">
                    <input
                      className="input papers-wb-title"
                      value={title}
                      disabled={busy}
                      maxLength={120}
                      onChange={(event) => {
                        setTitle(event.target.value)
                        setDirty(true)
                      }}
                      aria-label={copy.papersTitle}
                    />
                    <div className="panel-tools">
                      <div className="papers-wb-mode" role="group" aria-label={locale === 'zh' ? '编辑模式' : 'Editor mode'}>
                        {([
                          ['write', locale === 'zh' ? '编辑' : 'Write'],
                          ['split', locale === 'zh' ? '分栏' : 'Split'],
                          ['preview', locale === 'zh' ? '预览' : 'Preview'],
                        ] as const).map(([id, label]) => (
                          <button
                            key={id}
                            type="button"
                            className={'kind-switch-btn' + (mode === id ? ' is-on' : '')}
                            onClick={() => setMode(id)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy || !dirty}
                        onClick={() => void savePaper()}
                      >
                        {copy.papersSave}
                      </button>
                      <button type="button" className="btn" disabled={busy} onClick={() => void download('md')}>
                        {copy.papersDownload}
                      </button>
                      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void download('docx')}>
                        {copy.papersDownloadDocx}
                      </button>
                      <button type="button" className="btn" disabled={busy} onClick={() => void deletePaper()}>
                        {copy.papersDelete}
                      </button>
                    </div>
                  </div>

                  <div
                    className={
                      'papers-wb-stage' +
                      (mode === 'split' ? ' is-split' : mode === 'preview' ? ' is-preview' : ' is-write')
                    }
                  >
                    {mode !== 'preview' ? (
                      <textarea
                        ref={bodyRef}
                        className="input papers-wb-body"
                        value={body}
                        disabled={busy}
                        spellCheck={false}
                        onChange={(event) => {
                          setBody(event.target.value)
                          setDirty(true)
                        }}
                        onKeyDown={(event) => {
                          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
                            event.preventDefault()
                            void savePaper()
                          }
                        }}
                        aria-label={copy.papersBody}
                        placeholder={
                          locale === 'zh'
                            ? '在此写 Markdown 正文…（Ctrl/Cmd+S 保存）'
                            : 'Write Markdown here… (Ctrl/Cmd+S to save)'
                        }
                      />
                    ) : null}
                    {mode !== 'write' ? (
                      <div
                        className="papers-wb-preview"
                        dangerouslySetInnerHTML={{
                          __html: rendered || `<p class="muted">${escapeHtml(copy.papersPick)}</p>`,
                        }}
                      />
                    ) : null}
                  </div>

                  <footer className="papers-wb-foot">
                    <span className={dirty ? 'papers-wb-dirty' : 'muted'}>
                      {dirty
                        ? (locale === 'zh' ? '未保存更改' : 'Unsaved changes')
                        : savedFlash
                          ? (locale === 'zh' ? '已保存' : 'Saved')
                          : (locale === 'zh' ? '已与服务器同步' : 'Synced')}
                    </span>
                    <span className="muted">
                      {body.length} {locale === 'zh' ? '字' : 'chars'}
                      {' · '}
                      {current.updated_at.slice(0, 19).replace('T', ' ')}
                    </span>
                  </footer>
                </>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  )
}
