import type { ProjectBackup, ProjectSnapshot, ProjectPreview } from './compareProjects'
import { parseErSpec, parseUcSpec, parseSeqSpec, parsePositions } from './workbenchDraft'
import { asFlowSpec } from './flowSpec'
import { evidenceRows } from './compareReview'
import { validateSpec } from './spec'
import { validateSequenceSpec } from './sequenceSpec'
import { validateUseCaseSpec } from './usecaseSpec'
import { CANVAS_RATIOS } from './types'
import { DESCRIBE_TEXT_MAX } from './limits'
import { FONT_CSS } from './flowFonts'

const kinds = ['er', 'usecase', 'sequence', 'flow']
const maxBytes = 128 * 1024 * 1024

function requireValid(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid project backup')
}

function checkPng(url: string) {
  const prefix = 'data:image/png;base64,'
  requireValid(typeof url === 'string' && url.startsWith(prefix + 'iVBORw0KGgo'))
  const encoded = url.slice(prefix.length)
  requireValid(encoded.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(encoded))
  // Decode only the tail to check the PNG end marker without copying the full image.
  requireValid(atob(encoded.slice(-20)).endsWith('\x00\x00\x00\x00IEND\xaeB\x60\x82'))
}

function checkPreview({ outcome, layout }: ProjectPreview) {
  const style = outcome.kind === 'flow' ? outcome.style : outcome.result.style
  if (style) {
    requireValid(Object.prototype.hasOwnProperty.call(FONT_CSS, style.font) && Number.isFinite(style.fontSize) && style.fontSize > 0 &&
      Number.isFinite(style.lineWidth) && style.lineWidth > 0)
  }
  if (outcome.kind === 'flow') {
    const flow = asFlowSpec(outcome.spec)
    requireValid(flow?.nodes.length && flow.nodes.every(node => node.label.trim()))
    for (const point of Object.values(outcome.positions ?? {})) {
      requireValid(Number.isFinite(point.x) && Number.isFinite(point.y))
    }
    if (layout) {
      const { bounds, nodes, edges } = layout
      requireValid([bounds.xmin, bounds.ymin, bounds.width, bounds.height].every(Number.isFinite))
      requireValid(bounds.width > 0 && bounds.height > 0 && nodes.length === flow.nodes.length && edges.length === flow.edges.length)
      requireValid(nodes.every(node => flow.nodes.some(n => n.id === node.id) &&
        [node.x, node.y, node.width, node.height].every(Number.isFinite)))
      requireValid(edges.every(edge => flow.edges[edge.index] && edge.points.length >= 2 &&
        edge.points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))))
    }
    return
  }
  const { result, manual } = outcome
  requireValid(result.format === 'png' && CANVAS_RATIOS.includes(result.ratio) && typeof result.signature === 'string')
  for (const image of [result.overview, ...result.entities]) {
    requireValid(typeof image.filename === 'string')
    checkPng(image.url)
  }
  for (const map of Object.values(manual ?? {})) {
    if (map && Object.keys(map).length) requireValid(parsePositions(map))
  }
  const issues = outcome.kind === 'er' ? parseErSpec(outcome.spec) && validateSpec(outcome.spec)
    : outcome.kind === 'sequence' ? parseSeqSpec(outcome.spec) && validateSequenceSpec(outcome.spec)
      : outcome.kind === 'usecase' ? parseUcSpec(outcome.spec) && validateUseCaseSpec(outcome.spec) : null
  requireValid(issues && !issues.some(issue => issue.level === 'error'))
}

function checkSnapshot(snapshot: ProjectSnapshot) {
  const { brief, previews, selected, report } = snapshot
  requireValid(typeof brief.text === 'string' && brief.text.trim() && brief.text.length <= DESCRIBE_TEXT_MAX)
  for (const key of ['roles', 'objects', 'steps', 'branches'] as const) {
    const group = brief.business[key]
    requireValid(Array.isArray(group) && group.every(item => typeof item === 'string' && item.trim()))
  }
  requireValid(Array.isArray(selected) && selected.every(kind => kinds.includes(kind)) && new Set(selected).size === selected.length)
  requireValid(Array.isArray(previews) && previews.length > 0 && previews.length <= 4)
  const rows = new Map<string, string[]>()
  for (const preview of previews) {
    const kind = preview.outcome.kind
    requireValid(kinds.includes(kind) && !rows.has(kind))
    checkPreview(preview)
    rows.set(kind, evidenceRows(preview.outcome))
  }
  if (!report) return
  requireValid(Array.isArray(report.findings) && Object.keys(report.diagrams).length === rows.size)
  for (const [kind, expected] of rows) {
    requireValid(JSON.stringify(report.diagrams[kind as keyof typeof report.diagrams]) === JSON.stringify(expected))
  }
  for (const finding of report.findings) {
    requireValid(['missing', 'conflict', 'uncertain'].includes(finding.category) &&
      typeof finding.reason === 'string' && typeof finding.source === 'string' && finding.source &&
      brief.text.includes(finding.source) && Array.isArray(finding.evidence))
    for (const item of finding.evidence) {
      const entries = rows.get(item.kind)
      requireValid(entries && (item.row === null || (Number.isInteger(item.row) && item.row > 0 && item.row <= entries.length)))
    }
    if (finding.edit) {
      requireValid(typeof finding.edit.value === 'string' && ['sender', 'insert'].includes(finding.edit.action))
    }
  }
}

export function parseBackup(raw: string): ProjectBackup {
  const data: ProjectBackup = JSON.parse(raw)
  requireValid(data?.format === 'semantic-sand-project' && data.schema === 1 &&
    typeof data.name === 'string' && data.name.trim() === data.name && data.name.length > 0 && data.name.length <= 60 &&
    Array.isArray(data.versions) && data.versions.length > 0)
  data.versions.forEach((entry, index) => {
    requireValid(entry.version === index + 1 && Number.isFinite(entry.savedAt) && entry.savedAt > 0 &&
      entry.savedAt <= 8640000000000000)
    checkSnapshot(entry.snapshot)
  })
  return data
}

export async function readBackup(file: File) {
  requireValid(file.size > 0 && file.size <= maxBytes)
  return parseBackup(await file.text())
}

export function encodeBackup(backup: ProjectBackup) {
  const raw = JSON.stringify(backup)
  requireValid(new Blob([raw]).size <= maxBytes)
  return raw
}
