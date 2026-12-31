import { evidenceRows, type Finding, type ReviewInput } from '../compareReview'
import { generateBusiness, reviewComparison } from '../api'
import { resolveBrief, type SharedBrief } from '../compareBusiness'
import { useEffect, useRef, useState } from 'react'
import type { CompareDrafts } from '../compareDrafts'
import { generateCompareKind, type CompareKind, type CompareOutcome } from '../compareGenerate'
import { useLocale } from '../LocaleContext'
import type { DiagramKind } from '../types'
import FlowCompareSvg from './FlowCompareSvg'
import { DESCRIBE_TEXT_MAX } from '../limits'

const KINDS: CompareKind[] = ['er', 'usecase', 'sequence', 'flow']

type Cell = {
  phase?: 'generating' | 'rendering'
  error?: string
  preview?: { outcome: CompareOutcome; brief: SharedBrief }
  applied?: boolean
}

export default function ComparePanel({
  open, current, drafts, token, onClose, onKind, onLogin, onAdopt,
}: {
  open: boolean
  current: DiagramKind | 'flow' | 'papers'
  drafts: CompareDrafts
  token?: string
  onClose: () => void
  onKind: (kind: CompareKind) => void
  onLogin: () => void
  onAdopt: (outcome: CompareOutcome, text: string) => void
}) {
  const { app: t } = useLocale()
  const c = t.compare
  const [text, setText] = useState('')
  const [selected, setSelected] = useState(KINDS)
  const [cells, setCells] = useState<Partial<Record<CompareKind, Cell>>>({})
  const [showDrafts, setShowDrafts] = useState(false)
  const [layouts, setLayouts] = useState<Partial<Record<CompareKind, { url?: string; error?: string }>>>({})
  const [expanded, setExpanded] = useState<CompareKind>()
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const hasDrafts = KINDS.some(kind => drafts[kind])
  const prompt = text.trim()
  const [brief, setBrief] = useState<SharedBrief>()
  const [briefError, setBriefError] = useState('')
  const [report, setReport] = useState<{ findings: Finding[]; diagrams: ReviewInput['diagrams'] }>()
  const [reviewError, setReviewError] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [location, setLocation] = useState<{ kind: CompareKind; row: number | null }>()
  const previewRef = useRef<HTMLElement>(null)
  const currentBrief = brief?.text === prompt ? brief : undefined

  useEffect(() => {
    if (!open) return
    setReviewing(false)
    setLocation(undefined)
    setShowDrafts(hasDrafts)
    setExpanded(undefined)
    setLayouts({})
    setCells(prev => Object.fromEntries(Object.entries(prev).map(([kind, cell]) =>
      [kind, { ...cell, phase: undefined, applied: false }])))
    setBusy(false)
    panel.current?.focus()
    return () => {
      controller.current?.abort()
      controller.current = null
    }
  }, [open])

  const label = (kind: CompareKind) => kind === 'usecase' ? t.kindUsecase
    : kind === 'sequence' ? t.kindSequence : kind === 'flow' ? t.shell.flow : 'E-R'

  function patch(kind: CompareKind, change: Partial<Cell>) {
    setCells(prev => ({ ...prev, [kind]: { ...prev[kind], ...change } }))
  }

  function invalidateReview() {
    setReport(undefined)
    setReviewError('')
    setLocation(undefined)
  }

  function stop() {
    setReviewing(false)
    controller.current?.abort()
    controller.current = null
    setBusy(false)
    for (const kind of KINDS) patch(kind, { phase: undefined })
  }

  async function run(jobs: CompareKind[]) {
    if (controller.current || !token || (showDrafts ? !jobs.length : !prompt)) return
    const task = new AbortController()
    controller.current = task
    setBusy(true)
    setBriefError('')
    if (!showDrafts && jobs.length) invalidateReview()
    let shared: SharedBrief | undefined
    if (!showDrafts) {
      try {
        shared = await resolveBrief(prompt, brief, task.signal, () => generateBusiness(prompt, token, task.signal))
        if (task.signal.aborted) return
        setBrief(shared)
      } catch (caught) {
        if (task.signal.aborted) return
        setBriefError(caught instanceof Error ? caught.message : c.failed)
        controller.current = null
        setBusy(false)
        return
      }
    }
    await Promise.all(jobs.map(async kind => {
      patch(kind, { phase: showDrafts ? 'rendering' : 'generating', error: undefined })
      try {
        if (showDrafts) {
          const result = await drafts[kind]?.render?.(token, task.signal)
          if (result && !task.signal.aborted) setLayouts(prev => ({ ...prev, [kind]: { url: result.overview.url } }))
        } else if (shared) {
          const outcome = await generateCompareKind(kind, prompt, token, task.signal, shared.business, phase => {
            if (!task.signal.aborted) patch(kind, { phase })
          })
          if (!task.signal.aborted) patch(kind, { preview: { outcome, brief: shared }, applied: false })
        }
      } catch (caught) {
        if (task.signal.aborted) return
        const error = caught instanceof Error ? caught.message : c.failed
        if (showDrafts) setLayouts(prev => ({ ...prev, [kind]: { error } }))
        else patch(kind, { error })
      } finally {
        if (!task.signal.aborted) patch(kind, { phase: undefined })
      }
    }))
    if (controller.current === task) {
      controller.current = null
      setBusy(false)
    }
  }

  const currentKinds = KINDS.filter(kind => currentBrief && cells[kind]?.preview?.brief === currentBrief)

  async function review() {
    if (!token || !currentBrief || controller.current || currentKinds.length < 2) return
    const diagrams: ReviewInput['diagrams'] = {}
    for (const kind of currentKinds) diagrams[kind] = evidenceRows(cells[kind]!.preview!.outcome)
    const task = new AbortController()
    controller.current = task
    setBusy(true)
    setReviewing(true)
    setReviewError('')
    try {
      const findings = await reviewComparison(prompt, { business: currentBrief.business, diagrams }, token, task.signal)
      if (!task.signal.aborted) setReport({ findings, diagrams })
    } catch (error) {
      if (!task.signal.aborted) setReviewError(error instanceof Error ? error.message : c.failed)
    } finally {
      if (controller.current === task) {
        controller.current = null
        setBusy(false)
        setReviewing(false)
      }
    }
  }

  useEffect(() => {
    if (!location || expanded !== location.kind) return
    const section = previewRef.current
    section?.scrollIntoView({ block: 'start' })
    const row = section?.querySelector<HTMLElement>('[aria-current="true"]')
    if (row?.parentElement) row.parentElement.scrollTop = row.offsetTop - row.parentElement.offsetTop
  }, [location, expanded])

  function apply(kind: CompareKind) {
    const preview = cells[kind]?.preview
    if (!preview || preview.brief !== currentBrief || busy || !window.confirm(label(kind) + ' · ' + c.confirmReplace)) return
    onAdopt(preview.outcome, preview.brief.text)
    patch(kind, { applied: true })
    setLayouts(prev => ({ ...prev, [kind]: undefined }))
  }

  useEffect(() => {
    if (!open) return
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      if (expanded) setExpanded(undefined)
      else onClose()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [open, expanded, onClose])

  if (!open) return null
  return (
    <div className="compare-layer" data-testid="compare-layer">
      <button type="button" className="compare-backdrop" aria-label={c.close} onClick={onClose} />
      <div ref={panel} tabIndex={-1} className="compare-panel" role="dialog" aria-modal="true"
        aria-labelledby="compare-title" data-testid="compare-panel">
        <div className="compare-head">
          <div>
            <h2 id="compare-title">{c.title}</h2>
            <p>{showDrafts ? c.draftLead : c.lead}</p>
          </div>
          <button type="button" className="btn" onClick={onClose} data-testid="compare-close">{c.close}</button>
        </div>
        <div className="compare-actions">
          {[true, false].map(mode => (
            <button type="button" key={String(mode)} className="btn btn-small" disabled={busy}
              aria-pressed={showDrafts === mode} onClick={() => { setShowDrafts(mode); setExpanded(undefined); setLocation(undefined) }}>
              {mode ? c.drafts : c.create}
            </button>
          ))}
          {busy && <button className="btn" onClick={stop} data-testid="compare-stop">{c.stop}</button>}
        </div>
        {!showDrafts && <>
          <label className="compare-describes compare-describe-card">
            <span>{c.describe} · {text.length} / {DESCRIBE_TEXT_MAX}</span>
            <textarea data-testid="compare-describe" value={text} maxLength={DESCRIBE_TEXT_MAX}
              rows={3} disabled={busy} placeholder={c.placeholder} onChange={event => { setText(event.target.value); setBriefError(''); invalidateReview() }} />
          </label>
          <div className="compare-actions">
            {currentBrief ? (
              <details className="compare-brief">
                <summary>{t.client.businessModel} · {c.viewBrief}</summary>
                <dl>
                  {(['roles', 'objects', 'steps', 'branches'] as const).map(group => (
                    <div key={group}>
                      <dt>{c[group]}</dt>
                      <dd>{currentBrief.business[group].join(group === 'steps' ? ' → ' : ' / ') || '—'}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            ) : busy ? <span role="status">{c.extracting}</span> : token &&
              <button className="link-btn" disabled={!prompt} onClick={() => void run([])}>{c.extract}</button>}
          </div>
          {briefError && <p role="alert" className="compare-error">{t.client.businessModel} · {briefError}</p>}
          <div className="compare-actions">
            {KINDS.map(kind => (
              <label key={kind}>
                <input type="checkbox" disabled={busy} checked={selected.includes(kind)}
                  onChange={event => setSelected(event.target.checked ? [...selected, kind] : selected.filter(k => k !== kind))} />
                {label(kind)}
              </label>
            ))}
            {token ? <button className="btn btn-primary" disabled={busy || !prompt || !selected.length}
              onClick={() => { setExpanded(undefined); void run(selected) }} data-testid="compare-generate">
              {busy ? c.generating : c.generate}
            </button> : <button className="btn btn-primary" onClick={onLogin} data-testid="compare-login">{c.goLogin}</button>}
          </div>
          {token && currentKinds.length >= 2 && (
            <div className="compare-actions">
              <button className="btn btn-small" disabled={busy} onClick={() => { setExpanded(undefined); void review() }}>
                {reviewing ? c.reviewing : c.review}
              </button>
              <span>{currentKinds.map(label).join(' · ')}</span>
            </div>
          )}
          {reviewError && <p role="alert" className="compare-error">{reviewError}</p>}
          {report && !expanded && (
            <div className="compare-report" role="region" aria-label={c.review}>
              {!report.findings.length && <p role="status">{c.clear}</p>}
              {report.findings.map((finding, index) => (
                <article key={index}>
                  <strong>{c[finding.category]} · {finding.reason}</strong>
                  <p>“{finding.source}”</p>
                  {finding.evidence.map((item, position) => (
                    <button className="link-btn" key={position} onClick={() => {
                      setLocation(item)
                      setExpanded(item.kind)
                    }}>
                      {label(item.kind)} · {item.row === null ? c.absent : report.diagrams[item.kind]?.[item.row - 1]}
                    </button>
                  ))}
                </article>
              ))}
            </div>
          )}
        </>}
        <div className={'compare-grid' + (expanded ? ' is-expanded' : '')}>
          {KINDS.filter(k => !expanded || expanded === k).map(kind => {
            const cell = cells[kind]
            const draft = drafts[kind]
            const preview = cell?.preview
            const outcome = preview?.outcome
            const stale = preview && preview.brief !== currentBrief
            const image = showDrafts ? draft?.imageUrl || layouts[kind]?.url
              : outcome && outcome.kind !== 'flow' ? outcome.result.overview.url : undefined
            const flow = showDrafts ? draft?.flow : outcome?.kind === 'flow' ? outcome.spec : undefined
            const error = showDrafts ? draft?.error || layouts[kind]?.error : cell?.error
            const ready = !!(image || flow)
            const title = showDrafts ? draft?.title : outcome?.spec.title
            return (
              <section ref={expanded ? previewRef : undefined} key={kind} className={'compare-cell' + (current === kind ? ' is-on' : '')} data-testid={`compare-cell-${kind}`}>
                <header>
                  <h3>{label(kind)}{title && ' · ' + title}</h3>
                  {ready && <button className="link-btn" onClick={() => { setLocation(undefined); setExpanded(expanded ? undefined : kind) }}>
                    {expanded ? c.collapse : c.expand}
                  </button>}
                </header>
                {!showDrafts && expanded && location?.kind === kind && report && (
                  <div className="compare-evidence">
                    {report.diagrams[kind]?.map((row, index) => (
                      <div key={index} aria-current={index + 1 === location.row}>{index + 1}. {row}</div>
                    ))}
                  </div>
                )}
                <div className={'compare-stage' + (ready ? '' : ' is-empty')}>
                  {cell?.phase ? <p role="status">{cell.phase === 'rendering' ? t.busyLayoutEllipsis : t.busyGenerateEllipsis}</p>
                    : image ? <img src={image} alt={label(kind)} />
                    : flow ? <FlowCompareSvg flow={flow} positions={showDrafts ? draft?.positions : undefined}
                      style={showDrafts ? draft?.style : undefined} />
                    : <p>{showDrafts ? draft ? draft.error || c.pending : c.noDraft : c.empty}</p>}
                </div>
                {error && !cell?.phase && (!showDrafts || !draft?.error) && <p role="alert" className="compare-error">{error}</p>}
                {!showDrafts && stale && <p className="compare-error">{c.stale}</p>}
                <footer className="compare-actions">
                  {showDrafts || cell?.applied ? <>
                    {!showDrafts && <span role="status">{c.applied}</span>}
                    {showDrafts && draft?.render && !ready && !draft.error &&
                      <button className="link-btn" disabled={busy} onClick={() => token ? void run([kind]) : onLogin()}>
                        {token ? c.layout : c.goLogin}
                      </button>}
                    <button className="link-btn" disabled={busy} data-testid={`compare-open-${kind}`}
                      onClick={() => { onKind(kind); onClose() }}>{c.openEditor}</button>
                  </> : preview && <button className="btn btn-primary btn-small" disabled={busy || stale}
                    data-testid={`compare-apply-${kind}`} onClick={() => apply(kind)}>{c.apply}</button>}
                  {!showDrafts && token && <button className="link-btn" disabled={busy || !prompt}
                    onClick={() => void run([kind])} data-testid={`compare-retry-${kind}`}>
                    {error ? c.retry : preview ? c.regenerate : c.single}
                  </button>}
                </footer>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
