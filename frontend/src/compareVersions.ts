import type { CompareKind } from './compareGenerate'
import type { ProjectPreview, ProjectSnapshot } from './compareProjects'
import type { EntityBox } from './types'

export type VersionItem = {
  text: string
  nodeId?: string
  nodeType?: import('./flowSpec').NodeKind
  point?: [number, number]
  box?: Pick<EntityBox, 'x' | 'y' | 'width' | 'height'>
  edge?: number
}
export type VersionChange = {
  kind: CompareKind | 'describe'
  action: 'added' | 'removed' | 'modified' | 'moved'
  before?: VersionItem
  after?: VersionItem
}

type Row = VersionItem & { group: string; id: string; key: string; value: string; refs?: string[]; ordered?: boolean }

function rows({ outcome: o, layout }: ProjectPreview): Row[] {
  const result: Row[] = []
  const boxes = o.kind === 'flow' ? undefined : o.result.layout
  const names = new Map<string, string>()
  const add = (group: string, id: string, key: string, text: string, value: unknown, item: Partial<Row> = {}) => {
    result.push({ group, id, key, text, value: JSON.stringify(value), ...item })
  }
  const node = (group: string, id: string, name: string, detail?: string) => {
    names.set(id, name)
    const box = boxes?.entities?.find(entry => entry.entity === name)
    add(group, id, name, detail ? name + ' · ' + detail : name, [name, detail], { box, point: o.manual?.nodes?.[id] })
  }
  const name = (id: string) => names.get(id) ?? id
  add('title:', '', '', o.spec.title, o.spec.title)
  switch (o.kind) {
    case 'er': {
      const attrs = (parent: string, list: typeof o.spec.entities[number]['attrs']) => {
        for (const attr of list) {
          const label = (attr.pk ? '*' : '') + attr.name
          add('attr:', attr.id, JSON.stringify([name(parent), attr.name]), name(parent) + ' · ' + label, label,
            { refs: [parent], point: o.manual?.attributes?.[attr.id] })
        }
      }
      for (const entity of o.spec.entities) {
        node('entity:', entity.id, entity.name)
        attrs(entity.id, entity.attrs)
      }
      o.spec.relations.forEach((relation, index) => {
        names.set(relation.id, relation.name)
        const ends = relation.ends.map(end => name(end.entityId) + ' (' + end.card + ')')
        add('relation:', relation.id, relation.name, [relation.name, ...ends].join(' · '),
          [relation.name, relation.ends.map(end => end.card)],
          { refs: relation.ends.map(end => end.entityId), box: boxes?.relations?.find(b => b.index === index),
            point: o.manual?.relations?.[relation.id] })
        attrs(relation.id, relation.attrs)
      })
      break
    }
    case 'usecase':
      add('system:', '', '', o.spec.system, o.spec.system)
      for (const actor of o.spec.actors) node('actor:', actor.id, actor.name, actor.kind)
      for (const item of o.spec.useCases) node('case:', item.id, item.name)
      for (const link of o.spec.links) {
        const text = name(link.actorId) + ' — ' + name(link.useCaseId)
        add('link:', link.id, text, text, null, { refs: [link.actorId, link.useCaseId] })
      }
      o.spec.dependencies.forEach((dep, index) => {
        const pair = name(dep.fromId) + ' → ' + name(dep.toId)
        add('dep:', dep.id, pair, pair + ' · ' + dep.kind, dep.kind,
          { refs: [dep.fromId, dep.toId], box: boxes?.dependencyLabels?.find(b => b.index === index),
            point: o.manual?.relations?.[dep.id] })
      })
      break
    case 'sequence':
      for (const participant of o.spec.participants) node('participant:', participant.id, participant.name, participant.kind)
      o.spec.messages.forEach((message, index) => {
        const pair = name(message.fromId) + ' → ' + name(message.toId)
        const text = pair + ' · ' + message.label + ' · ' + message.type
        add('message:', message.id, text, text, [message.label, message.type],
          { refs: [message.fromId, message.toId], ordered: true, box: boxes?.messages?.find(b => b.index === index) })
      })
      break
    case 'flow':
      for (const item of o.spec.nodes) {
        const point = o.positions?.[item.id]
        const box = layout?.nodes.find(n => n.id === item.id)
        add('node:', item.id, item.label, item.label, [item.label, item.type],
          { box, nodeId: item.id, nodeType: item.type, point: point && [point.x, point.y] })
        names.set(item.id, item.label)
      }
      o.spec.edges.forEach((edge, index) => {
        const pair = name(edge.from) + ' → ' + name(edge.to)
        const text = edge.label ? pair + ' · ' + edge.label : pair
        add('edge:', JSON.stringify([edge.from, edge.to, edge.label]), text, text, edge.label,
          { edge: index, refs: [edge.from, edge.to] })
      })
  }
  return result
}

function compareRows(kind: CompareKind, old: Row[], next: Row[]): VersionChange[] {
  const changes: VersionChange[] = []
  const pairs = new Map<Row, Row>()
  const used = new Set<Row>()
  // Regenerated diagrams can assign fresh IDs. Match exact semantic rows before treating them as additions.
  for (const phase of ['stableId', 'key', 'generatedId'] as const) {
    for (const before of old) {
      if (pairs.has(before)) continue
      const generated = before.group === 'node:' && /^flow-node-\d+$/.test(before.id)
      if (phase !== 'key' && (phase === 'generatedId') !== generated) continue
      const field = phase === 'key' ? 'key' : 'id'
      const after = next.find(item => !used.has(item) && item.group === before.group && item[field] === before[field])
      if (after) {
        pairs.set(before, after)
        used.add(after)
      }
    }
  }
  const previousOrder = old.filter(row => row.ordered && pairs.has(row))
  const currentOrder = next.filter(row => row.ordered && used.has(row))
  const ids = new Map<string, string>()
  for (const [before, after] of pairs) ids.set(before.id, after.id)
  // Flow edges have no ID. Match a relabeled edge only when its endpoints identify a single remaining edge.
  const unmatchedEdges = old.filter(row => row.group === 'edge:' && !pairs.has(row))
  for (const before of unmatchedEdges) {
    const endpoints = JSON.stringify(before.refs)
    if (unmatchedEdges.some(row => row !== before && JSON.stringify(row.refs) === endpoints)) continue
    const mapped = JSON.stringify(before.refs?.map(id => ids.get(id)))
    const matches = next.filter(row => row.group === 'edge:' && !used.has(row) && JSON.stringify(row.refs) === mapped)
    if (matches.length === 1) {
      pairs.set(before, matches[0])
      used.add(matches[0])
    }
  }
  for (const before of old) {
    const after = pairs.get(before)
    if (!after) {
      changes.push({ kind, action: 'removed', before })
      continue
    }
    const reordered = before.ordered && previousOrder.indexOf(before) !== currentOrder.indexOf(after)
    const changed = before.value !== after.value || before.refs?.length !== after.refs?.length ||
      before.refs?.some((id, i) => ids.get(id) !== after.refs?.[i])
    if (changed || reordered) {
      const display = (row: Row, order: Row[]) => reordered ? { ...row, text: (order.indexOf(row) + 1) + '. ' + row.text } : row
      changes.push({ kind, action: 'modified', before: display(before, previousOrder), after: display(after, currentOrder) })
    }
    if (JSON.stringify(before.point) !== JSON.stringify(after.point)) {
      changes.push({ kind, action: 'moved', before, after })
    }
  }
  for (const after of next) {
    if (!used.has(after)) changes.push({ kind, action: 'added', after })
  }
  return changes
}

export function compareVersions(before: ProjectSnapshot, after: ProjectSnapshot): VersionChange[] {
  const changes: VersionChange[] = []
  if (before.brief.text !== after.brief.text) {
    changes.push({ kind: 'describe', action: 'modified', before: { text: before.brief.text }, after: { text: after.brief.text } })
  }
  for (const kind of ['er', 'usecase', 'sequence', 'flow'] as const) {
    const old = before.previews.find(p => p.outcome.kind === kind)
    const next = after.previews.find(p => p.outcome.kind === kind)
    if (!old && !next) continue
    if (!old || !next) {
      changes.push({ kind, action: old ? 'removed' : 'added',
        before: old && { text: old.outcome.spec.title }, after: next && { text: next.outcome.spec.title } })
    } else {
      changes.push(...compareRows(kind, rows(old), rows(next)))
    }
  }
  return changes
}
