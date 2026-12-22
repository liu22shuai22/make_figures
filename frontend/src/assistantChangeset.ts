import { asFlowSpec, type FlowSpec } from './flowSpec'
import { parseSpec } from './spec'
import { parseUseCaseSpec } from './usecaseSpec'
import { parseSequenceSpec } from './sequenceSpec'
import type { SequenceSpecDraft, SpecDraft, UseCaseSpecDraft } from './types'

export interface ChangesetOp {
  id: string
  op: string
  args: Record<string, unknown>
  zh: string
  en: string
  dependsOn: string[]
}

export interface Changeset {
  kind: 'flow' | 'er' | 'usecase' | 'sequence'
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
  if (action.type !== 'changeset' || !['flow', 'er', 'usecase', 'sequence'].includes(action.diagram_kind ?? '')) return null
  if (!Array.isArray(action.ops) || !action.ops.length || !action.ops.every(isOp)) return null
  const ids = new Set(action.ops.map(op => op.id))
  if (ids.size !== action.ops.length || action.ops.some(op => op.dependsOn.some(dep => !ids.has(dep)))) return null
  if (action.diagram_kind === 'flow') {
    const spec = asFlowSpec(action.spec)
    return spec ? { kind: 'flow', ops: action.ops, spec } : null
  }
  if (!action.spec || typeof action.spec !== 'object') return null
  const parsed = action.diagram_kind === 'er' ? parseSpec(action.spec)
    : action.diagram_kind === 'usecase' ? parseUseCaseSpec(action.spec) : parseSequenceSpec(action.spec)
  return parsed.ok ? { kind: action.diagram_kind as 'er' | 'usecase' | 'sequence', ops: action.ops, spec: action.spec as Record<string, unknown> } : null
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

/** Keep actor and use-case ids for unchanged names so manual layout survives. */
export function useCaseDraftFromSpec(source: UseCaseSpecDraft, raw: unknown): UseCaseSpecDraft | null {
  const parsed = parseUseCaseSpec(raw)
  if (!parsed.ok) return null
  const actorsByName = new Map(source.actors.map(actor => [actor.name.trim(), actor.id]))
  const casesByName = new Map(source.useCases.map(item => [item.name.trim(), item.id]))
  const actors = parsed.spec.actors.map(actor => ({ ...actor, id: actorsByName.get(actor.name.trim()) ?? actor.id }))
  const useCases = parsed.spec.useCases.map(item => ({ ...item, id: casesByName.get(item.name.trim()) ?? item.id }))
  const actorId = new Map(parsed.spec.actors.map((actor, index) => [actor.id, actors[index].id]))
  const caseId = new Map(parsed.spec.useCases.map((item, index) => [item.id, useCases[index].id]))
  const links = parsed.spec.links.map(link => {
    const next = { ...link, actorId: actorId.get(link.actorId) ?? link.actorId, useCaseId: caseId.get(link.useCaseId) ?? link.useCaseId }
    const prev = source.links.find(old => old.actorId === next.actorId && old.useCaseId === next.useCaseId)
    return prev ? { ...next, id: prev.id } : next
  })
  const dependencies = parsed.spec.dependencies.map(dep => {
    const next = { ...dep, fromId: caseId.get(dep.fromId) ?? dep.fromId, toId: caseId.get(dep.toId) ?? dep.toId }
    const prev = source.dependencies.find(old => old.kind === next.kind && old.fromId === next.fromId && old.toId === next.toId)
    return prev ? { ...next, id: prev.id } : next
  })
  return {
    ...parsed.spec,
    title: parsed.spec.title || source.title,
    system: parsed.spec.system || source.system,
    actors, useCases, links, dependencies,
  }
}

/** Keep participant ids for unchanged names; messages are matched back by content and order. */
export function sequenceDraftFromSpec(source: SequenceSpecDraft, raw: unknown): SequenceSpecDraft | null {
  const parsed = parseSequenceSpec(raw)
  if (!parsed.ok) return null
  const byName = new Map(source.participants.map(item => [item.name.trim(), item.id]))
  const participants = parsed.spec.participants.map(item => ({ ...item, id: byName.get(item.name.trim()) ?? item.id }))
  const idOf = new Map(parsed.spec.participants.map((item, index) => [item.id, participants[index].id]))
  const used = new Set<string>()
  const messages = parsed.spec.messages.map(message => {
    const next = { ...message, fromId: idOf.get(message.fromId) ?? message.fromId, toId: idOf.get(message.toId) ?? message.toId }
    const prev = source.messages.find(old => !used.has(old.id) && old.fromId === next.fromId && old.toId === next.toId
      && old.label.trim() === next.label.trim() && old.type === next.type)
    if (!prev) return next
    used.add(prev.id)
    return { ...next, id: prev.id }
  })
  return { title: parsed.spec.title || source.title, participants, messages }
}
