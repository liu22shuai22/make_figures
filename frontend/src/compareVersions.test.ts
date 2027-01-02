import { expect, it } from 'vitest'
import { compareVersions } from './compareVersions'
import type { ProjectSnapshot } from './compareProjects'
import { parseSpec } from './spec'
import { parseSequenceSpec } from './sequenceSpec'
import { parseUseCaseSpec } from './usecaseSpec'
import { SAMPLE_JSON } from './sample'
import { SEQUENCE_SAMPLE_JSON } from './sequenceSample'
import { USECASE_SAMPLE_JSON } from './usecaseSample'
import { layoutFlowFixed } from './flowLayout'
import type { FlowSpec } from './flowSpec'
import type { RenderResult } from './types'

const result: RenderResult = {
  format: 'png', ratio: 'auto', signature: '', renderedAt: 1, entities: [],
  overview: { filename: 'preview.png', url: '' },
}

function refund(version: number): ProjectSnapshot {
  const er = parseSpec(SAMPLE_JSON)
  const sequence = parseSequenceSpec(SEQUENCE_SAMPLE_JSON)
  const usecase = parseUseCaseSpec(USECASE_SAMPLE_JSON)
  if (!er.ok || !sequence.ok || !usecase.ok) throw new Error('Invalid sample')
  const spec: FlowSpec = {
    title: '退款流程',
    nodes: [
      { id: 'a', type: 'start', label: '审核' },
      { id: 'b', type: 'end', label: version === 1 ? '通知买家' : '记录原因并通知买家' },
    ],
    edges: [{ from: 'a', to: 'b', label: '驳回' }],
  }
  const positions = { a: { x: 30, y: 110 }, b: { x: version === 1 ? 60 : 120, y: 330 } }
  return {
    brief: { text: '驳回时记录原因并通知买家', business: { roles: ['买家'], objects: [], steps: ['审核'], branches: ['驳回'] } },
    selected: ['er', 'sequence', 'usecase', 'flow'],
    previews: [
      { outcome: { kind: 'er', spec: er.spec, result } },
      { outcome: { kind: 'sequence', spec: sequence.spec, result } },
      { outcome: { kind: 'usecase', spec: usecase.spec, result } },
      { outcome: { kind: 'flow', spec, positions }, layout: layoutFlowFixed(spec, 10.5, positions) },
    ],
  }
}

it('separates the refund node rename from its movement without reporting a changed edge', () => {
  const changes = compareVersions(refund(1), refund(2))
  expect(changes).toMatchObject([
    { kind: 'flow', action: 'modified', before: { text: '通知买家' }, after: { text: '记录原因并通知买家' } },
    { kind: 'flow', action: 'moved', before: { point: [60, 330] }, after: { point: [120, 330] } },
  ])
  expect(changes[0].after?.box).toBeDefined()
  expect(compareVersions(refund(2), refund(3))).toEqual([])
})

it('compares requirements, cardinality, use cases and message order independently', () => {
  const before = refund(2)
  const after = structuredClone(before)
  after.brief.text += '。'
  for (const { outcome } of after.previews) {
    if (outcome.kind === 'er') outcome.spec.relations[0].ends[0].card = 'p'
    if (outcome.kind === 'usecase') outcome.spec.useCases.push({ id: 'extra', name: '复核退款' })
    if (outcome.kind === 'sequence') outcome.spec.messages.reverse()
  }
  const changes = compareVersions(before, after)
  expect(changes.filter(item => item.kind !== 'sequence')).toMatchObject([
    { kind: 'describe', action: 'modified' },
    { kind: 'er', action: 'modified' },
    { kind: 'usecase', action: 'added' },
  ])
  expect(changes.some(item => item.kind === 'sequence' && item.action === 'modified')).toBe(true)
  expect(compareVersions(after, before).some(item => item.kind === 'usecase' && item.action === 'removed')).toBe(true)
})

it('matches a relabeled branch by endpoints and keeps duplicate branches distinct', () => {
  const before = refund(2)
  const after = structuredClone(before)
  const flow = after.previews[3].outcome
  if (flow.kind !== 'flow') throw new Error('Expected flow')
  flow.spec.edges[0].label = '复核失败'
  expect(compareVersions(before, after)).toMatchObject([
    { kind: 'flow', action: 'modified', after: { edge: 0 } },
  ])
  flow.spec.edges.push({ from: 'a', to: 'b', label: '取消' })
  expect(compareVersions(before, after).map(item => item.action)).toEqual(['removed', 'added', 'added'])
})
