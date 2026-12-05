export type NodeKind = 'start' | 'end' | 'process' | 'decision'

export interface FlowNode {
  id: string
  label: string
  type: NodeKind
}

export interface FlowEdge {
  from: string
  to: string
  label: string
}

export interface FlowSpec {
  title: string
  nodes: FlowNode[]
  edges: FlowEdge[]
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** Accept ID-based drafts and legacy files with name-based endpoints. */
export function asFlowSpec(raw: unknown): FlowSpec | null {
  if (!object(raw) || (raw.kind !== undefined && raw.kind !== 'flow')) return null
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return null
  if (raw.nodes.length > 32 || raw.edges.length > 64) return null
  if (raw.title !== undefined && (typeof raw.title !== 'string' || raw.title.length > 80)) return null
  const nodes: FlowNode[] = []
  const ids = new Set<string>()
  for (const value of raw.nodes) {
    if (!object(value) || typeof value.label !== 'string' || value.label.length > 24) return null
    if (!['start', 'end', 'process', 'decision'].includes(String(value.type))) return null
    if (value.id !== undefined && (typeof value.id !== 'string' || !value.id.trim() || ids.has(value.id))) return null
    if (typeof value.id === 'string') ids.add(value.id)
  }
  for (const [index, value] of raw.nodes.entries()) {
    let id = value.id as string | undefined
    if (id === undefined) {
      id = 'flow-node-' + index
      while (ids.has(id)) id += '-'
      ids.add(id)
    }
    nodes.push({ id, label: value.label as string, type: value.type as NodeKind })
  }
  function endpoint(value: unknown): string | null {
    if (typeof value !== 'string') return null
    if (ids.has(value)) return value
    const matches = nodes.filter(node => node.label.trim() === value.trim())
    return matches.length === 1 ? matches[0].id : null
  }
  const edges: FlowEdge[] = []
  for (const value of raw.edges) {
    if (!object(value)) return null
    const from = endpoint(value.from), to = endpoint(value.to)
    const label = value.label ?? ''
    if (!from || !to || typeof label !== 'string' || label.length > 16) return null
    edges.push({ from, to, label })
  }
  return { title: typeof raw.title === 'string' ? raw.title : '', nodes, edges }
}
