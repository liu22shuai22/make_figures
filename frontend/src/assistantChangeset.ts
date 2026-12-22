import { asFlowSpec, type FlowSpec } from './flowSpec'

export interface ChangesetOp {
  id: string
  op: string
  args: Record<string, unknown>
  zh: string
  en: string
  dependsOn: string[]
}

export interface Changeset {
  kind: 'flow'
  ops: ChangesetOp[]
  spec: FlowSpec
}

function isOp(value: unknown): value is ChangesetOp {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return typeof item.id === 'string' && typeof item.op === 'string' && typeof item.zh === 'string'
    && typeof item.en === 'string' && !!item.args && typeof item.args === 'object' && !Array.isArray(item.args)
    && Array.isArray(item.dependsOn) && item.dependsOn.every(dep => typeof dep === 'string')
}

export function readChangeset(action: { type: string; diagram_kind?: string; spec?: unknown; ops?: unknown }): Changeset | null {
  if (action.type !== 'changeset' || action.diagram_kind !== 'flow') return null
  if (!Array.isArray(action.ops) || !action.ops.length || !action.ops.every(isOp)) return null
  const ids = new Set(action.ops.map(op => op.id))
  if (ids.size !== action.ops.length || action.ops.some(op => op.dependsOn.some(dep => !ids.has(dep)))) return null
  const spec = asFlowSpec(action.spec)
  return spec ? { kind: 'flow', ops: action.ops, spec } : null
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
