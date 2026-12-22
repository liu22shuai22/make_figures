import { asFlowSpec, type FlowSpec } from './flowSpec'
import { parseSpec } from './spec'
import type { SpecDraft } from './types'

export interface ChangesetOp {
  id: string
  op: string
  args: Record<string, unknown>
  zh: string
  en: string
  dependsOn: string[]
}

export interface Changeset {
  kind: 'flow' | 'er'
  ops: ChangesetOp[]
  spec: FlowSpec | Record<string, unknown>
}

function isOp(value: unknown): value is ChangesetOp {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && typeof item.op === 'string' && typeof item.zh === 'string'
    && typeof item.en === 'string' && !!item.args && typeof item.args === 'object' && !Array.isArray(item.args)
    && Array.isArray(item.dependsOn) && item.dependsOn.every(dep => typeof dep === 'string')
}

export function readChangeset(action: { type: string; diagram_kind?: string; spec?: unknown; ops?: unknown }): Changeset | null {
  if (action.type !== 'changeset' || (action.diagram_kind !== 'flow' && action.diagram_kind !== 'er')) return null
  if (!Array.isArray(action.ops) || !action.ops.length || !action.ops.every(isOp)) return null
  const ids = new Set(action.ops.map(op => op.id))
  if (ids.size !== action.ops.length || action.ops.some(op => op.dependsOn.some(dep => !ids.has(dep)))) return null
  if (action.diagram_kind === 'flow') {
    const spec = asFlowSpec(action.spec)
    return spec ? { kind: 'flow', ops: action.ops, spec } : null
  }
  const parsed = parseSpec(action.spec)
  return parsed.ok && action.spec && typeof action.spec === 'object'
    ? { kind: 'er', ops: action.ops, spec: action.spec as Record<string, unknown> }
    : null
}

/** Ticking an op also ticks what it depends on; unticking also unticks what depends on it. */
export function toggleOp(ops: ChangesetOp[], selected: ReadonlySet<string>, id: string, on: boolean): Set<string> {
  const next = new Set(selected)
  const queue = [id]
  while (queue.length) {
    const current = queue.pop()!
    if (on ? next.has(current) && current !== id : !next.has(current) && current !== id) continue
    if (on) next.add(current)
    else next.delete(current)
    const linked = on
      ? ops.find(op => op.id === current)?.dependsOn ?? []
      : ops.filter(op => op.dependsOn.includes(current)).map(op => op.id)
    queue.push(...linked)
  }
  return next
}

export function opLabel(op: ChangesetOp, locale: string): string {
  return locale === 'zh' || locale === 'zh-Hant' ? op.zh : op.en
}

/** Positions are kept only when the node set is unchanged; otherwise the flow is laid out again. */
export function sameNodeIds(a: FlowSpec, b: FlowSpec): boolean {
  if (a.nodes.length !== b.nodes.length) return false
  const ids = new Set(a.nodes.map(node => node.id))
  return b.nodes.every(node => ids.has(node.id))
}

/** Keep entity ids for unchanged names so manual layout survives a rename of something else. */
export function erDraftFromSpec(source: SpecDraft, raw: unknown): SpecDraft | null {
  const parsed = parseSpec(raw)
  if (!parsed.ok) return null
  const byName = new Map(source.entities.map(entity => [entity.name.trim(), entity]))
  const entities = parsed.spec.entities.map(entity => {
    const prev = byName.get(entity.name.trim())
    if (!prev) return entity
    const attrs = new Map(prev.attrs.map(attr => [attr.name.trim(), attr.id]))
    return { ...entity, id: prev.id, attrs: entity.attrs.map(attr => ({ ...attr, id: attrs.get(attr.name.trim()) ?? attr.id })) }
  })
  const keptId = new Map(parsed.spec.entities.map((entity, index) => [entity.id, entities[index].id]))
  const nameOf = new Map(entities.map(entity => [entity.id, entity.name.trim()]))
  const used = new Set<string>()
  const relations = parsed.spec.relations.map(raw => {
    const relation = { ...raw, ends: raw.ends.map(end => ({ ...end, entityId: keptId.get(end.entityId) ?? end.entityId })) }
    const ends = relation.ends.map(end => nameOf.get(end.entityId) ?? '')
    const prev = source.relations.find(old => !used.has(old.id) && old.name.trim() === relation.name.trim()
      && old.ends.length === ends.length
      && old.ends.every((end, index) => {
        const name = source.entities.find(entity => entity.id === end.entityId)?.name.trim()
        return name === ends[index]
      }))
    if (!prev) return relation
    used.add(prev.id)
    const attrs = new Map(prev.attrs.map(attr => [attr.name.trim(), attr.id]))
    return { ...relation, id: prev.id, attrs: relation.attrs.map(attr => ({ ...attr, id: attrs.get(attr.name.trim()) ?? attr.id })) }
  })
  return { title: parsed.spec.title || source.title, entities, relations }
}
