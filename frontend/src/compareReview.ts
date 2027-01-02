import type { CompareKind, CompareOutcome } from './compareGenerate'
import { toJsonSpec } from './spec'
import { toSequenceJson, validateSequenceSpec } from './sequenceSpec'
import { toUseCaseJson } from './usecaseSpec'
import type { BusinessModel } from './compareBusiness'
import { asFlowSpec } from './flowSpec'
import type { FlowSpec } from './flowSpec'
import type { SequenceSpecDraft } from './types'
import { measureNode, type FlowLayout, type FlowPositions } from './flowLayout'

export function insertedPositions(flow: FlowSpec, layout: FlowLayout, fontSize: number): FlowPositions {
  const added = flow.nodes.find(node => !layout.nodes.some(old => old.id === node.id))
  if (!added) throw new Error('Missing new node')
  const from = layout.nodes.find(node => flow.edges.some(edge => edge.from === node.id && edge.to === added.id))
  const to = layout.nodes.find(node => flow.edges.some(edge => edge.from === added.id && edge.to === node.id))
  if (!from || !to) throw new Error('Missing endpoints')
  const size = measureNode(added, fontSize)
  const positions = Object.fromEntries(layout.nodes.map(({ id, x, y }) => [id, { x, y }]))
  const y = (from.y + to.y) / 2
  const x = (from.x + to.x) / 2
  const candidates = [{ x: to.x, y }, { x, y }, { x: from.x, y }]
  const spacing = size.width + 40
  for (let offset = 1; offset <= layout.nodes.length + 1; offset++) {
    candidates.push({ x: x + offset * spacing, y }, { x: x - offset * spacing, y })
  }
  const point = candidates.find(candidate => candidate.y >= size.height / 2 + 40 && layout.nodes.every(node =>
    Math.abs(node.x - candidate.x) >= (node.width + size.width) / 2 + 16 ||
    Math.abs(node.y - candidate.y) >= (node.height + size.height) / 2 + 16))
  if (!point) throw new Error('No room for new node')
  return { ...positions, [added.id]: point }
}

export type ReviewInput = {
  focus?: { source: string; reason: string }
  business: BusinessModel
  diagrams: Partial<Record<CompareKind, string[]>>
}

export type Finding = {
  needsReview?: boolean
  category: 'conflict' | 'missing' | 'uncertain'
  source: string
  reason: string
  evidence: { kind: CompareKind; row: number | null }[]
  edit?: { action: 'sender' | 'insert'; row: number; value: string } | null
}

export type CompareReport = {
  findings: Finding[]
  diagrams: ReviewInput['diagrams']
  partial?: boolean
}

export function updateReport(report: CompareReport, applied: Finding, outcome: CompareOutcome): CompareReport {
  const kind = outcome.kind
  const previous = report.diagrams[kind] ?? []
  const rows = evidenceRows(outcome)
  const findings = report.findings.filter(item => item !== applied).map(item => {
    if (item.needsReview || !item.evidence.some(entry => entry.kind === kind)) return item
    const evidence = item.evidence.map(entry => {
      if (entry.kind !== kind || entry.row === null) return entry
      const old = previous[entry.row - 1]
      if (rows[entry.row - 1] === old && kind === 'sequence') return entry
      const index = rows.indexOf(old)
      if (index < 0 || rows.lastIndexOf(old) !== index || previous.lastIndexOf(old) !== previous.indexOf(old)) return null
      return { ...entry, row: index + 1 }
    })
    if (evidence.some(entry => !entry) || evidence.some(entry => entry?.kind === kind && entry.row === null)) {
      return { ...item, needsReview: true, edit: null, evidence: [] }
    }
    const valid = evidence.filter(entry => entry !== null)
    const edit = item.edit
    const target = edit?.action === 'sender' ? 'sequence' : 'flow'
    if (!edit || target !== kind) return { ...item, evidence: valid }
    const row = kind === 'sequence' ? edit.row : rows.indexOf(previous[edit.row - 1]) + 1
    return { ...item, evidence: valid, edit: { ...edit, row } }
  })
  return { findings, diagrams: { ...report.diagrams, [kind]: rows }, partial: true }
}

export type Proposal = {
  before: string
  after: string[]
} & ({ kind: 'sequence'; spec: SequenceSpecDraft } | { kind: 'flow'; spec: FlowSpec })

export function proposeEdit(finding: Finding, outcome?: CompareOutcome): Proposal | undefined {
  const edit = finding.edit
  if (!edit || !outcome || !edit.value.trim() || !finding.source.includes(edit.value)) return
  if (!finding.evidence.some(item => item.kind === outcome.kind && item.row === edit.row)) return
  const before = evidenceRows(outcome)[edit.row - 1]
  if (!before) return
  if (outcome.kind === 'sequence' && edit.action === 'sender' && finding.category === 'conflict') {
    const { participants, messages } = outcome.spec
    const index = edit.row - participants.length - 1
    const message = messages[index]
    const sender = participants.find(item => item.name.trim() === edit.value)
    if (!message || !sender || sender.id === message.fromId || sender.id === message.toId) return
    const spec = { ...outcome.spec, messages: messages.map((item, i) =>
      i === index ? { ...item, fromId: sender.id } : item) }
    if (validateSequenceSpec(spec).some(issue => issue.level === 'error')) return
    return { kind: 'sequence', spec, before, after: [evidenceRows({ ...outcome, spec })[edit.row - 1]] }
  }
  if (outcome.kind === 'flow' && edit.action === 'insert' && finding.category === 'missing') {
    const { nodes, edges } = outcome.spec
    const index = edit.row - nodes.length - 1
    const edge = edges[index]
    if (!edge || nodes.some(node => node.label.trim() === edit.value)) return
    let id = 'inserted-step'
    while (nodes.some(node => node.id === id)) id += '-'
    const spec = asFlowSpec({
      ...outcome.spec,
      nodes: [...nodes, { id, label: edit.value, type: 'process' }],
      edges: [...edges.slice(0, index), { ...edge, to: id }, { from: id, to: edge.to, label: '' }, ...edges.slice(index + 1)],
    })
    if (!spec) return
    const after = evidenceRows({ kind: 'flow', spec }).slice(edit.row, edit.row + 2)
    return { kind: 'flow', spec, before, after }
  }
}

export function evidenceRows(outcome: CompareOutcome): string[] {
  switch (outcome.kind) {
    case 'er': {
      const { entities, relations } = toJsonSpec(outcome.spec)
      return [
        ...entities.map(entity => [entity.name, ...entity.attrs].join(' · ')),
        ...relations.map(relation => {
          const ends = relation.entities.map((name, index) => `${name} (${relation.card[index]})`)
          return [relation.name, ...ends, ...relation.attrs].join(' · ')
        }),
      ]
    }
    case 'usecase': {
      const { actors, useCases, links, dependencies } = toUseCaseJson(outcome.spec)
      return [
        ...actors.map(actor => actor.name),
        ...useCases.map(item => item.name),
        ...links.map(link => `${link.actor} — ${link.useCase}`),
        ...dependencies.map(dep => `${dep.from} → ${dep.to} (${dep.kind})`),
      ]
    }
    case 'sequence': {
      const { participants, messages } = toSequenceJson(outcome.spec)
      return [
        ...participants.map(item => item.name),
        ...messages.map(message => `${message.from} → ${message.to} · ${message.label}`),
      ]
    }
    case 'flow': {
      const { nodes, edges } = outcome.spec
      const names = new Map(nodes.map(node => [node.id, node.label]))
      return [
        ...nodes.map(node => node.label),
        ...edges.map(edge => `${names.get(edge.from)} → ${names.get(edge.to)}${edge.label ? ' · ' + edge.label : ''}`),
      ]
    }
  }
}
