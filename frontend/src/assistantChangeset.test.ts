import { describe, expect, it } from 'vitest'
import { readChangeset, sameNodeIds, toggleOp, type ChangesetOp } from './assistantChangeset'

const op = (id: string, dependsOn: string[] = []): ChangesetOp => ({ id, op: 'add_edge', args: {}, zh: id, en: id, dependsOn })
const ops = [op('op1'), op('op2'), op('op3', ['op1']), op('op4', ['op1', 'op3'])]
const all = new Set(ops.map(item => item.id))

describe('assistant changeset', () => {
  it('unticks dependents transitively and reticks dependencies', () => {
    const without = toggleOp(ops, all, 'op1', false)
    expect([...without]).toEqual(['op2'])
    const back = toggleOp(ops, without, 'op4', true)
    expect([...back].sort()).toEqual(['op1', 'op2', 'op3', 'op4'])
    expect([...toggleOp(ops, all, 'op2', false)].sort()).toEqual(['op1', 'op3', 'op4'])
  })

  it('rejects malformed actions and dangling dependencies', () => {
    const spec = { title: 't', nodes: [{ id: 's', label: '开始', type: 'start' }, { id: 'e', label: '结束', type: 'end' }],
      edges: [{ from: 's', to: 'e', label: '' }] }
    expect(readChangeset({ type: 'changeset', diagram_kind: 'flow', spec, ops })?.ops).toHaveLength(4)
    expect(readChangeset({ type: 'changeset', diagram_kind: 'flow', spec, ops: [op('op1', ['op9'])] })).toBeNull()
    expect(readChangeset({ type: 'changeset', diagram_kind: 'er', spec, ops })).toBeNull()
    const er = { title: 't', entities: [{ name: '学生', attrs: ['*学号'] }], relations: [] }
    expect(readChangeset({ type: 'changeset', diagram_kind: 'er', spec: er, ops })?.kind).toBe('er')
    const uc = { actors: [{ name: '读者' }], useCases: [{ name: '借书' }], links: [{ actor: '读者', useCase: '借书' }] }
    expect(readChangeset({ type: 'changeset', diagram_kind: 'usecase', spec: uc, ops })?.kind).toBe('usecase')
    expect(readChangeset({ type: 'changeset', diagram_kind: 'flow', spec: { nodes: 1 }, ops })).toBeNull()
  })

  it('detects node set changes for layout reset', () => {
    const a = { title: '', nodes: [{ id: 'x', label: 'x', type: 'process' as const }], edges: [] }
    expect(sameNodeIds(a, { ...a, nodes: [{ ...a.nodes[0], label: 'y' }] })).toBe(true)
    expect(sameNodeIds(a, { ...a, nodes: [{ id: 'z', label: 'x', type: 'process' as const }] })).toBe(false)
  })
})
