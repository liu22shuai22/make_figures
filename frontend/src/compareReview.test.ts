import { expect, it } from 'vitest'
import { evidenceRows, insertedPositions, proposeEdit, updateReport, type Finding } from './compareReview'
import { layoutFlowFixed } from './flowLayout'
import type { CompareOutcome } from './compareGenerate'

const sequence: CompareOutcome = {
  kind: 'sequence',
  spec: {
    title: '退款',
    participants: ['商家', '买家', '支付平台'].map((name, index) => ({ id: String(index), name, kind: 'actor' })),
    messages: [
      { id: 'm', fromId: '0', toId: '1', label: '通知退款成功', type: 'async' },
      { id: 'n', fromId: '0', toId: '2', label: '发起退款', type: 'sync' },
    ],
  },
  result: { signature: '', format: 'png', ratio: 'auto', renderedAt: 0, overview: { filename: '', url: '' }, entities: [] },
}
const sender: Finding = {
  category: 'conflict', reason: '', source: '支付平台通知买家退款成功',
  evidence: [{ kind: 'sequence', row: 4 }],
  edit: { action: 'sender', row: 4, value: '支付平台' },
}

it('changes only the sender in the proposed copy', () => {
  const change = proposeEdit(sender, sequence)
  expect(change?.kind).toBe('sequence')
  if (change?.kind !== 'sequence') return
  expect(change.spec.messages[0]).toEqual({ ...sequence.spec.messages[0], fromId: '2' })
  expect(sequence.spec.messages[0].fromId).toBe('0')
  expect(proposeEdit({ ...sender, category: 'uncertain' }, sequence)).toBeUndefined()
  expect(proposeEdit({ ...sender, evidence: [] }, sequence)).toBeUndefined()
})

it('splits only the cited branch, preserving the original condition', () => {
  const flow: CompareOutcome = {
    kind: 'flow',
    spec: {
      title: '审核',
      nodes: [{ id: 'a', type: 'decision', label: '审核' }, { id: 'b', type: 'process', label: '通知买家' }],
      edges: [{ from: 'a', to: 'b', label: '驳回' }],
    },
  }
  const missing: Finding = {
    category: 'missing', reason: '', source: '记录驳回原因并通知买家',
    evidence: [{ kind: 'flow', row: 3 }],
    edit: { action: 'insert', row: 3, value: '记录驳回原因' },
  }
  const change = proposeEdit(missing, flow)
  expect(change?.after).toEqual(['审核 → 记录驳回原因 · 驳回', '记录驳回原因 → 通知买家'])
  expect(flow.spec.edges).toHaveLength(1)
  if (change?.kind !== 'flow') throw new Error('No proposal')
  const manual = { a: { x: 0, y: 240 }, b: { x: 190, y: 400 } }
  const original = layoutFlowFixed(flow.spec, 10.5, manual)
  const positions = insertedPositions(change.spec, original, 10.5)
  expect(positions).toMatchObject(manual)
  const updated = layoutFlowFixed(change.spec, 10.5, positions)
  const added = updated.nodes.find(node => node.id !== 'a' && node.id !== 'b')!
  for (const node of original.nodes) {
    expect(Math.abs(node.x - added.x) >= (node.width + added.width) / 2 ||
      Math.abs(node.y - added.y) >= (node.height + added.height) / 2).toBe(true)
  }
  const unaffected = { ...sender, evidence: [...sender.evidence, { kind: 'flow' as const, row: 2 }] }
  const affected = { ...sender, evidence: [...sender.evidence, { kind: 'flow' as const, row: 3 }] }
  const report = { findings: [missing, unaffected, affected], diagrams: { sequence: evidenceRows(sequence), flow: evidenceRows(flow) } }
  const next = updateReport(report, missing, { kind: 'flow', spec: change.spec })
  expect(next.findings).toHaveLength(2)
  expect(proposeEdit(next.findings[0], sequence)?.kind).toBe('sequence')
  expect(next.findings[1]).toMatchObject({ needsReview: true, edit: null, evidence: [] })
  expect(report.findings).toHaveLength(3)
  expect(proposeEdit({ ...missing, evidence: [{ kind: 'flow', row: 1 }], edit: { ...missing.edit!, row: 1 } }, flow)).toBeUndefined()
})

it('moves later edge references after a step is inserted', () => {
  const flow: CompareOutcome = {
    kind: 'flow',
    spec: {
      title: '审批',
      nodes: [{ id: 'a', label: '审核', type: 'decision' }, { id: 'b', label: '通知', type: 'process' }],
      edges: [{ from: 'a', to: 'b', label: '驳回' }, { from: 'a', to: 'b', label: '通过' }],
    },
  }
  const insert = (row: number, value: string): Finding => ({
    source: value, reason: '', category: 'missing', evidence: [{ kind: 'flow', row }],
    edit: { action: 'insert', row, value },
  })
  const first = insert(3, '记录原因')
  const second = insert(4, '退款')
  const change = proposeEdit(first, flow)
  if (change?.kind !== 'flow') throw new Error('No proposal')
  const current: CompareOutcome = { kind: 'flow', spec: change.spec }
  const next = updateReport({ findings: [first, second], diagrams: { flow: evidenceRows(flow) } }, first, current)
  expect(next.findings[0].edit?.row).toBe(6)
  expect(proposeEdit(next.findings[0], current)?.before).toBe('审核 → 通知 · 通过')
})
