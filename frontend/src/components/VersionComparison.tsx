import { useEffect, useState } from 'react'
import { loadVersion, type ProjectPreview, type ProjectVersion } from '../compareProjects'
import { compareVersions, type VersionChange, type VersionItem } from '../compareVersions'
import { useLocale } from '../LocaleContext'
import type { CompareKind } from '../compareGenerate'
import FlowCompareSvg from './FlowCompareSvg'

function Preview({ preview, other, item }: { preview?: ProjectPreview; other?: ProjectPreview; item: VersionItem }) {
  if (!preview) return null
  const { outcome, layout } = preview
  if (outcome.kind === 'flow') {
    // Both drawings must use the same origin and scale when comparing positions.
    let prepared = layout
    if (layout && other?.layout) {
      const a = layout.bounds, b = other.layout.bounds
      const xmin = Math.min(a.xmin, b.xmin), ymin = Math.min(a.ymin, b.ymin)
      const width = Math.max(a.xmin + a.width, b.xmin + b.width) - xmin
      const height = Math.max(a.ymin + a.height, b.ymin + b.height) - ymin
      prepared = { ...layout, bounds: { xmin, ymin, width, height } }
    }
    return <FlowCompareSvg flow={outcome.spec} positions={outcome.positions} prepared={prepared}
      style={outcome.style} highlight={item} />
  }
  const { overview, layout: frame } = outcome.result
  const box = item.box
  return <div className="version-image">
    <img src={overview.url} alt={outcome.spec.title} />
    {box && frame && frame.width > 0 && frame.height > 0 && <span className="version-marker" style={{
      left: (box.x - frame.x) / frame.width * 100 + '%',
      top: (box.y - frame.y) / frame.height * 100 + '%',
      width: box.width / frame.width * 100 + '%',
      height: box.height / frame.height * 100 + '%',
    }} />}
  </div>
}

export default function VersionComparison({ owner, project, versions, label, onBack }: {
  owner: string
  project: ProjectVersion
  versions: ProjectVersion[]
  label: (kind: CompareKind) => string
  onBack: () => void
}) {
  const { app: { compare: c, flow } } = useLocale()
  const choices = versions.filter(entry => entry.name === project.name).sort((a, b) => a.version - b.version)
  const previous = choices.find(entry => entry.version === project.version - 1)
  const [from, setFrom] = useState(previous?.version ?? project.version)
  const [to, setTo] = useState(previous ? project.version : choices[1].version)
  const [active, setActive] = useState(0)
  const [error, setError] = useState(false)
  const [result, setResult] = useState<{
    changes: VersionChange[]
    previews: ProjectPreview[][]
  }>()
  useEffect(() => {
    let current = true
    setResult(undefined)
    setError(false)
    setActive(0)
    const load = (version: number) => loadVersion(owner, { ...project, version })
    Promise.all([load(from), load(to)]).then(([old, next]) => {
      if (current) setResult({ changes: compareVersions(old, next), previews: [old.previews, next.previews] })
    }).catch(() => { if (current) setError(true) })
    return () => { current = false }
  }, [owner, project, from, to])

  const change = result?.changes[active]
  const previews = result?.previews.map(items => items.find(p => p.outcome.kind === change?.kind))
  const name = (item: VersionChange) => item.kind === 'describe' ? c.describe : label(item.kind)
  const options = choices.map(entry => <option key={entry.version} value={entry.version}>
    v{entry.version} · {new Date(entry.savedAt).toLocaleString()}
  </option>)
  return <section className="compare-versions" aria-label={c.compareVersions}>
    <div className="compare-actions compare-projects">
      <button className="btn btn-small" onClick={onBack}>{c.backToProject}</button>
      <strong>{project.name}</strong>
      <label>{c.before}<select value={from} onChange={event => {
        const value = Number(event.target.value)
        if (value === to) setTo(from)
        setFrom(value)
      }}>{options}</select></label>
      <label>{c.after}<select value={to} onChange={event => {
        const value = Number(event.target.value)
        if (value === from) setFrom(to)
        setTo(value)
      }}>{options}</select></label>
    </div>
    {error && <p role="alert">{c.projectFailed}</p>}
    {!error && !result && <p role="status">{c.loadingVersions}</p>}
    {result && <p role="status">{result.changes.length ? c.changes + ' · ' + result.changes.length : c.noChanges}</p>}
    {change && result && <div className="version-grid">
      <div className="version-list">
        {result.changes.map((entry, index) => <button key={index} className="btn btn-small"
          aria-pressed={index === active} onClick={() => setActive(index)}>
          <strong>{name(entry)} · {c[entry.action]}</strong>
          <span>{entry.after?.text ?? entry.before?.text}</span>
        </button>)}
      </div>
      <div className="version-details">
        {[change.before, change.after].map((item, index) => <article key={index}>
          <strong>{index ? c.after : c.before} · v{index ? to : from}</strong>
          <p>{item?.text ?? '—'}{item?.nodeType && ' · ' + flow.nodeKinds[item.nodeType]}</p>
          {item && change.action === 'moved' && <p>{item.point ? '(' + item.point.join(', ') + ')' : c.autoPosition}</p>}
          {item && <Preview item={item} preview={previews?.[index]} other={previews?.[1 - index]} />}
        </article>)}
      </div>
    </div>}
  </section>
}
