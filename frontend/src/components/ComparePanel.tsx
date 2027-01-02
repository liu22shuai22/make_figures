import { evidenceRows, insertedPositions, proposeEdit, updateReport, type CompareReport, type Proposal, type Finding, type ReviewInput } from '../compareReview'
import { generateBusiness, reviewComparison } from '../api'
import { resolveBrief, type SharedBrief } from '../compareBusiness'
import { useEffect, useRef, useState } from 'react'
import type { CompareDrafts } from '../compareDrafts'
import { generateCompareKind, renderCompareSequence, type CompareKind, type CompareOutcome } from '../compareGenerate'
import { useLocale } from '../LocaleContext'
import { DEFAULT_RENDER_STYLE, type DiagramKind } from '../types'
import FlowCompareSvg, { prepareFlowPreview } from './FlowCompareSvg'
import VersionComparison from './VersionComparison'
import { DESCRIBE_TEXT_MAX } from '../limits'
import { downloadBytes, downloadText } from '../download'
import { encodeBackup, readBackup } from '../compareBackup'
import { availableName, backupProject, importProject, type ProjectBackup } from '../compareProjects'
import { listVersions, loadVersion, saveVersion, type ProjectVersion, type ProjectSnapshot } from '../compareProjects'

const KINDS: CompareKind[] = ['er', 'usecase', 'sequence', 'flow']

type Cell = {
  phase?: 'generating' | 'rendering'
  error?: string
  preview?: { outcome: CompareOutcome; brief: SharedBrief; layout?: Awaited<ReturnType<typeof prepareFlowPreview>> }
  applied?: boolean
}

export default function ComparePanel({
  open, current, drafts, token, username, onClose, onKind, onLogin, onAdopt,
}: {
  open: boolean
  current: DiagramKind | 'flow' | 'papers'
  drafts: CompareDrafts
  token?: string
  username: string | null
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
  const [working, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const hasDrafts = KINDS.some(kind => drafts[kind])
  const prompt = text.trim()
  const [brief, setBrief] = useState<SharedBrief>()
  const [briefError, setBriefError] = useState('')
  const [report, setReport] = useState<CompareReport>()
  const [dismissed, setDismissed] = useState<Finding[]>([])
  const [history, setHistory] = useState<{ kind: CompareKind; cell: Cell; report: CompareReport; dismissed: Finding[] }[]>([])
  const undo = history[history.length - 1]
  const [reviewError, setReviewError] = useState('')
  const [exportError, setExportError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [versions, setVersions] = useState<ProjectVersion[]>([])
  const [projectName, setProjectName] = useState('')
  const [project, setProject] = useState<ProjectVersion>()
  const [comparing, setComparing] = useState(false)
  const [projectError, setProjectError] = useState('')
  const [backup, setBackup] = useState<ProjectBackup>()
  const [imported, setImported] = useState<ProjectVersion>()
  const fileInput = useRef<HTMLInputElement>(null)
  const [saving, setSaving] = useState(false)
  const busy = working || saving
  const [saved, setSaved] = useState<ProjectSnapshot>()
  const [location, setLocation] = useState<{ kind: CompareKind; row: number | null }>()
  const previewRef = useRef<HTMLElement>(null)
  const currentBrief = brief?.text === prompt ? brief : undefined

  useEffect(() => {
    if (!open || !username || saving) return
    let active = true
    listVersions(username).then(rows => {
      if (active) setVersions(rows)
    }).catch(() => { if (active) setProjectError(c.projectFailed) })
    return () => { active = false }
  }, [open, username, c.projectFailed, saving])

  useEffect(() => {
    if (!open) return
    setReviewing(false)
    setExporting(false)
    setComparing(false)
    setBackup(undefined)
    setExportError('')
    setLocation(undefined)
    setShowDrafts(hasDrafts && !project)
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
    setExportError('')
    setHistory([])
    setDismissed([])
    setReport(undefined)
    setReviewError('')
    setLocation(undefined)
  }

  async function confirmEdit(finding: Finding, proposal: Proposal) {
    const kind = proposal.kind
    const previous = cells[kind]
    if (!report || !token || !currentBrief || !previous?.preview || controller.current) return
    const task = new AbortController()
    controller.current = task
    setBusy(true)
    setReviewError('')
    try {
      const original = previous.preview.outcome
      const outcome: CompareOutcome = proposal.kind === 'sequence'
        ? await renderCompareSequence(proposal.spec, token, task.signal, original)
        : { kind: 'flow', spec: proposal.spec, style: original.kind === 'flow' ? original.style : undefined }
      if (outcome.kind === 'flow' && original.kind === 'flow' && original.positions) {
        const old = previous.preview.layout ?? await prepareFlowPreview(original.spec, task.signal, original.style?.fontSize, original.positions)
        outcome.positions = insertedPositions(outcome.spec, old, original.style?.fontSize ?? DEFAULT_RENDER_STYLE.fontSize)
      }
      const layout = outcome.kind === 'flow'
        ? await prepareFlowPreview(outcome.spec, task.signal, outcome.style?.fontSize, outcome.positions)
        : undefined
      if (task.signal.aborted) return
      const next = updateReport(report, finding, outcome)
      setHistory(prev => [...prev, { kind, cell: previous, report, dismissed }].slice(-12))
      setReport(next)
      const remaining = report.findings.filter(item => item !== finding)
      setDismissed(next.findings.filter((_, index) => dismissed.includes(remaining[index])))
      setLocation(undefined)
      patch(kind, { preview: { outcome, brief: currentBrief, layout }, applied: false, error: undefined })
      setExpanded(next.findings.length ? undefined : kind)
    } catch (error) {
      if (!task.signal.aborted) setReviewError(kind === 'flow' ? c.editFailed : error instanceof Error ? error.message : c.failed)
    } finally {
      if (controller.current === task) {
        controller.current = null
        setBusy(false)
      }
    }
  }

  function undoEdit() {
    if (!undo || controller.current) return
    setCells(prev => ({ ...prev, [undo.kind]: undo.cell }))
    setReport(undo.report)
    setReviewError('')
    setDismissed(undo.dismissed)
    setHistory(prev => prev.slice(0, -1))
    setExpanded(undefined)
    setLocation(undefined)
  }

  function stop() {
    setExporting(false)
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
  const previews = currentKinds.map(kind => cells[kind]!.preview!)
  const dirty = !saved || saved.brief !== currentBrief || saved.report !== report ||
    saved.selected.length !== selected.length || saved.selected.some(kind => !selected.includes(kind)) ||
    saved.previews.length !== previews.length || saved.previews.some((item, i) => item.outcome !== previews[i].outcome)
  const projectLabel = project && project.name + ' · v' + project.version
  const importName = backup && availableName(backup.name, new Set(versions.map(row => row.name)), c.importSuffix)

  async function downloadBackup() {
    if (!username || !project || busy) return
    setSaving(true)
    setProjectError('')
    try {
      const data = await backupProject(username, project.name)
      const name = project.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      await downloadText(name + '.sand.json', encodeBackup(data))
    } catch {
      setProjectError(c.backupFailed)
    } finally {
      setSaving(false)
    }
  }

  async function inspectBackup(file: File) {
    setSaving(true)
    setProjectError('')
    setImported(undefined)
    setBackup(undefined)
    try {
      setBackup(await readBackup(file))
    } catch {
      setProjectError(c.invalidBackup)
    } finally {
      setSaving(false)
    }
  }

  async function confirmImport() {
    if (!username || !backup || busy) return
    setSaving(true)
    setProjectError('')
    try {
      const latest = await importProject(username, backup, c.importSuffix)
      setBackup(undefined)
      setImported(latest)
    } catch {
      setProjectError(c.projectFailed)
    } finally {
      setSaving(false)
    }
  }

  async function saveProject() {
    const name = projectName.trim()
    if (!username || !name || !currentBrief || !previews.length || busy || saving) return
    const snapshot: ProjectSnapshot = {
      brief: currentBrief,
      previews: previews.map(({ outcome, layout }) => ({ outcome, layout })),
      report,
      selected,
    }
    setProjectError('')
    setSaving(true)
    try {
      const version = await saveVersion(username, name, snapshot)
      setProject(version)
      setSaved(snapshot)
    } catch {
      setProjectError(c.projectFailed)
    } finally {
      setSaving(false)
    }
  }

  async function restoreProject(version: ProjectVersion) {
    if (!username || busy || saving || (dirty && (prompt || previews.length) && !window.confirm(c.replacePreview))) return
    setSaving(true)
    setProjectError('')
    try {
      const snapshot = await loadVersion(username, version)
      const restored: Partial<Record<CompareKind, Cell>> = {}
      for (const preview of snapshot.previews) {
        restored[preview.outcome.kind] = { preview: { ...preview, brief: snapshot.brief } }
      }
      invalidateReview()
      setText(snapshot.brief.text)
      setBrief(snapshot.brief)
      setBriefError('')
      setCells(restored)
      setSelected(snapshot.selected)
      setReport(snapshot.report)
      setProjectName(version.name)
      setImported(undefined)
      setBackup(undefined)
      setProject(version)
      setSaved(snapshot)
      setExpanded(undefined)
      setShowDrafts(false)
      panel.current?.scrollTo({ top: 0 })
    } catch {
      setProjectError(c.projectFailed)
    } finally {
      setSaving(false)
    }
  }

  async function captureDraft(kind: CompareKind) {
    const draft = drafts[kind]
    if (!draft?.capture || !currentBrief || !token || busy || controller.current) return
    if (!window.confirm(label(kind) + ' · ' + c.confirmCapture)) return
    const task = new AbortController()
    controller.current = task
    setBusy(true)
    setProjectError('')
    try {
      const outcome = await draft.capture(token, task.signal)
      const layout = outcome.kind === 'flow'
        ? await prepareFlowPreview(outcome.spec, task.signal, outcome.style?.fontSize, outcome.positions)
        : undefined
      if (task.signal.aborted) return
      const old = cells[kind]?.preview?.outcome
      if (!old || JSON.stringify(evidenceRows(old)) !== JSON.stringify(evidenceRows(outcome))) invalidateReview()
      else setHistory([])
      patch(kind, { preview: { outcome, layout, brief: currentBrief }, applied: false, error: undefined })
    } catch {
      if (!task.signal.aborted) setProjectError(c.captureFailed)
    } finally {
      if (controller.current === task) {
        controller.current = null
        setBusy(false)
      }
    }
  }
  const exportKinds = currentKinds.filter(kind => selected.includes(kind))
  const missing = selected.filter(kind => !currentKinds.includes(kind))

  async function exportArchive() {
    if (controller.current || !exportKinds.length) return
    const task = new AbortController()
    controller.current = task
    setBusy(true)
    setExporting(true)
    setExportError('')
    try {
      const { buildArchive, reportText } = await import('../compareExport')
      const chosen = exportKinds.map(kind => cells[kind]!.preview!)
      const version = project && !dirty ? projectLabel : undefined
      const bytes = await buildArchive(chosen, prompt, report && reportText(report, c, label, version), task.signal)
      const filename = version ? 'Semantic-Sand-v' + project!.version + '.zip' : 'Semantic-Sand.zip'
      if (!task.signal.aborted) await downloadBytes(filename, bytes, 'application/zip')
    } catch {
      if (!task.signal.aborted) setExportError(c.exportFailed)
    } finally {
      if (controller.current === task) {
        controller.current = null
        setBusy(false)
        setExporting(false)
      }
    }
  }

  async function review(focus?: Finding) {
    if (!token || !currentBrief || controller.current || currentKinds.length < 2) return
    const diagrams: ReviewInput['diagrams'] = {}
    for (const kind of currentKinds) diagrams[kind] = evidenceRows(cells[kind]!.preview!.outcome)
    const task = new AbortController()
    controller.current = task
    setBusy(true)
    setReviewing(true)
    setReviewError('')
    try {
      const input: ReviewInput = { business: currentBrief.business, diagrams }
      if (focus) input.focus = { source: focus.source, reason: focus.reason }
      const findings = await reviewComparison(prompt, input, token, task.signal)
      if (!task.signal.aborted) {
        if (focus && report) {
          setReport({ ...report, findings: report.findings.flatMap(item => item === focus ? findings : [item]) })
        } else {
          setDismissed([])
          setReport({ findings, diagrams })
        }
      }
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
    setHistory(prev => prev.filter(entry => entry.kind !== kind))
    patch(kind, { applied: true })
    setLayouts(prev => ({ ...prev, [kind]: undefined }))
  }

  useEffect(() => {
    if (!open) return
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      if (comparing) setComparing(false)
      else if (expanded) setExpanded(undefined)
      else onClose()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [open, expanded, comparing, onClose])

  if (!open) return null
  return (
    <div className="compare-layer" data-testid="compare-layer">
      <button type="button" className="compare-backdrop" aria-label={c.close} onClick={onClose} />
      <div ref={panel} tabIndex={-1} className="compare-panel" role="dialog" aria-modal="true"
        aria-labelledby="compare-title" data-testid="compare-panel">
        <div className="compare-head">
          <div>
            <h2 id="compare-title">{comparing ? c.compareVersions : c.title}</h2>
            <p>{comparing ? c.savedOnly : showDrafts ? c.draftLead : c.lead}</p>
          </div>
          <button type="button" className="btn" onClick={onClose} data-testid="compare-close">{c.close}</button>
        </div>
        {comparing && username && project ? (
          <VersionComparison owner={username} project={project} versions={versions} label={label}
            onBack={() => setComparing(false)} />
        ) : <>
        <div className="compare-actions">
          {[true, false].map(mode => (
            <button type="button" key={String(mode)} className="btn btn-small" disabled={busy}
              aria-pressed={showDrafts === mode} onClick={() => { setShowDrafts(mode); setExpanded(undefined); setLocation(undefined) }}>
              {mode ? c.drafts : c.create}
            </button>
          ))}
          {working && <button className="btn" onClick={stop} data-testid="compare-stop">{c.stop}</button>}
        </div>
        {username && (
          <div className="compare-actions compare-projects">
            <select aria-label={c.openVersion} disabled={busy || saving} value=""
              onChange={event => { const entry = versions[Number(event.target.value)]; if (entry) void restoreProject(entry) }}>
              <option value="" disabled>{c.openVersion}</option>
              {versions.map((entry, index) => (
                <option key={JSON.stringify([entry.name, entry.version])} value={index}>
                  {entry.name} · v{entry.version} · {new Date(entry.savedAt).toLocaleString()}
                </option>
              ))}
            </select>
            {!showDrafts && <>
              <input aria-label={c.projectName} placeholder={c.projectName} maxLength={60} value={projectName}
                disabled={busy || saving} onChange={event => setProjectName(event.target.value)} />
              <button className="btn btn-small" disabled={busy || saving || !projectName.trim() || !previews.length}
                onClick={() => void saveProject()}>{c.saveVersion}</button>
            </>}
            {project && !showDrafts && <span role="status">{projectLabel}{dirty ? ' · ' + c.dirty : ''}</span>}
            {project && versions.filter(entry => entry.name === project.name).length > 1 &&
              <button className="btn btn-small" disabled={busy} onClick={() => {
                setComparing(true)
                panel.current?.scrollTo({ top: 0 })
              }}>{c.compareVersions}</button>}
            {project && <button className="btn btn-small" disabled={busy} onClick={() => void downloadBackup()}>
              {c.backupProject}
            </button>}
            <input hidden type="file" accept=".json,application/json" ref={fileInput} onChange={event => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void inspectBackup(file)
            }} />
            <button className="btn btn-small" disabled={busy} onClick={() => fileInput.current?.click()}>{c.importProject}</button>
            {projectError && <span role="alert" className="compare-error">{projectError}</span>}
            {imported && <button className="link-btn" disabled={busy} onClick={() => void restoreProject(imported)}>
              {c.openImported} · {imported.name} · v{imported.version}
            </button>}
          </div>
        )}
        {backup && (
          <section className="compare-report" aria-label={c.importProject}>
            <strong>{backup.name} · {backup.versions.length} {c.versionCount}</strong>
            {importName !== backup.name && <p>{c.importAs} · {importName}</p>}
            {backup.versions.map(({ version, savedAt, snapshot }) => (
              <p key={version}>v{version} · {new Date(savedAt).toLocaleString()} · {snapshot.previews.map(item =>
                label(item.outcome.kind)).join(' · ')}{snapshot.report ? ' · ' + c.review : ''}</p>
            ))}
            <div className="compare-actions">
              <button className="btn btn-primary btn-small" disabled={busy} onClick={() => void confirmImport()}>{c.confirmImport}</button>
              <button className="btn btn-small" disabled={busy} onClick={() => setBackup(undefined)}>{c.cancelImport}</button>
            </div>
          </section>
        )}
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
          {currentKinds.length > 0 && (
            <div className="compare-actions">
              <button className="btn btn-small" disabled={busy || !exportKinds.length} onClick={() => void exportArchive()}>
                {exporting ? c.exporting : c.exportZip}
              </button>
              {exportKinds.length > 0 && <span>{[
                ...exportKinds.map(kind => label(kind) + (kind === 'flow' ? '.svg' : '.png')),
                c.describe, ...(report ? [c.review] : []),
              ].join(' · ')}</span>}
              {missing.length > 0 && <span className="muted">{c.skipped} · {missing.map(label).join(' · ')}</span>}
            </div>
          )}
          {exportError && <p role="alert" className="compare-error">{exportError}</p>}
          {token && currentKinds.length >= 2 && (
            <div className="compare-actions">
              <button className="btn btn-small" disabled={busy} onClick={() => { setExpanded(undefined); void review() }}>
                {reviewing ? c.reviewing : c.review}
              </button>
              <span>{currentKinds.map(label).join(' · ')}</span>
            </div>
          )}
          {reviewError && <p role="alert" className="compare-error">{reviewError}</p>}
          {undo && (
            <div className="compare-actions" role="status">
              <span>{label(undo.kind)} · {c.updated}</span>
              <button className="btn btn-small" disabled={busy} onClick={undoEdit}>{c.undo}</button>
            </div>
          )}
          {report && !expanded && (
            <div className="compare-report" role="region" aria-label={c.review}>
              {report.partial && <p role="status">{c.partial}</p>}
              {!report.partial && !report.findings.length && <p role="status">{c.clear}</p>}
              {report.findings.map((finding, index) => {
                const target = finding.edit?.action === 'sender' ? 'sequence' : 'flow'
                const proposal = proposeEdit(finding, cells[target]?.preview?.outcome)
                return <article key={index}>
                  <strong>{finding.needsReview ? c.needsReview : c[finding.category]} · {finding.reason}</strong>
                  <p>“{finding.source}”</p>
                  {finding.needsReview && (
                    <button className="btn btn-small" disabled={busy} onClick={() => void review(finding)}>
                      {reviewing ? c.reviewing : c.recheck}
                    </button>
                  )}
                  {finding.evidence.map((item, position) => (
                    <button className="link-btn" key={position} onClick={() => {
                      setLocation(item)
                      setExpanded(item.kind)
                    }}>
                      {label(item.kind)} · {item.row === null ? c.absent : report.diagrams[item.kind]?.[item.row - 1]}
                    </button>
                  ))}
                  {proposal && dismissed.includes(finding) && (
                    <button className="link-btn" disabled={busy}
                      onClick={() => setDismissed(prev => prev.filter(item => item !== finding))}>
                      {c.restoreSuggestion}
                    </button>
                  )}
                  {proposal && !dismissed.includes(finding) && (
                    <div className="compare-edit">
                      <p>{c.before} · {proposal.before}</p>
                      <p>{c.after} · {proposal.after.join(' / ')}</p>
                      <div className="compare-actions">
                        <button className="btn btn-primary btn-small" disabled={busy} onClick={() => void confirmEdit(finding, proposal)}>
                          {c.confirmEdit}
                        </button>
                        <button className="btn btn-small" disabled={busy} onClick={() => setDismissed(prev => [...prev, finding])}>
                          {c.cancelSuggestion}
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              })}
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
                    : flow ? <FlowCompareSvg flow={flow} prepared={showDrafts ? undefined : preview?.layout}
                      positions={showDrafts ? draft?.positions : outcome?.kind === 'flow' ? outcome.positions : undefined}
                      style={showDrafts ? draft?.style : outcome?.kind === 'flow' ? outcome.style : undefined} />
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
                  {!showDrafts && currentBrief && token && draft?.capture && !draft.error &&
                    <button className="link-btn" disabled={busy} onClick={() => void captureDraft(kind)}>{c.capture}</button>}
                  {!showDrafts && token && <button className="link-btn" disabled={busy || !prompt}
                    onClick={() => void run([kind])} data-testid={`compare-retry-${kind}`}>
                    {error ? c.retry : preview ? c.regenerate : c.single}
                  </button>}
                </footer>
              </section>
            )
          })}
        </div>
        </>}
      </div>
    </div>
  )
}
