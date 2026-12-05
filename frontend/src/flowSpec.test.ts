import { describe, expect, it } from 'vitest'
import { asFlowSpec } from './flowSpec'

const nodes = [
  { id: 's', label: '开始', type: 'start' },
  { id: 'a', label: '处理', type: 'process' },
  { id: 'b', label: '处理', type: 'process' },
  { id: 'e', label: '结束', type: 'end' },
]
const spec = { kind: 'flow', title: '测试', nodes, edges: [
  { from: 's', to: 'a', label: '' },
  { from: 'a', to: 'b', label: '' },
  { from: 'b', to: 'e', label: '' },
] }

describe('flow JSON boundaries', () => {
  it('preserves IDs and endpoints with duplicate node labels across JSON roundtrip', () => {
    expect(asFlowSpec(JSON.parse(JSON.stringify(spec)))).toEqual({
      title: spec.title, nodes, edges: spec.edges,
    })
  })
  it('restores legacy files without IDs and with name-based edges', () => {
    const result = asFlowSpec({ nodes: [
      { label: '开始', type: 'start' }, { label: '结束', type: 'end' },
    ], edges: [{ from: '开始', to: '结束' }] })
    expect(result?.edges).toEqual([{
      from: result?.nodes[0].id, to: result?.nodes[1].id, label: '',
    }])
  })
  it('rejects malformed values before replacing the draft', () => {
    for (const invalid of [
      { ...spec, nodes: [null] },
      { ...spec, nodes: [{ id: 'x', label: 9, type: 'process' }] },
      { ...spec, nodes: [{ id: 'x', label: 'x', type: 'unknown' }] },
      { ...spec, nodes: [nodes[0], nodes[0]] },
      { ...spec, edges: [null] },
      { ...spec, edges: [{ from: 's', to: 'missing' }] },
      { ...spec, kind: 'usecase' },
    ]) expect(asFlowSpec(invalid)).toBeNull()
  })
  it('rejects ambiguous name endpoints while preferring exact IDs', () => {
    expect(asFlowSpec({ ...spec, edges: [{ from: 's', to: '处理' }] })).toBeNull()
    expect(asFlowSpec({ ...spec, nodes: [{ ...nodes[0], label: 'a' }, ...nodes.slice(1)] })
      ?.edges[0].to).toBe('a')
  })
})
