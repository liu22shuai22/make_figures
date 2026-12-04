import { expect, it } from 'vitest'
import { buildRenamePlan } from './assistantEdits'
import { reportIsCurrent, reviewTargets, type SkillReport } from './assistantReview'
import { toSequenceJson, validateSequenceSpec } from './sequenceSpec'
import type { SequenceSpecDraft } from './types'

const source: SequenceSpecDraft = {
  title: '预约',
  participants: [{ id: 'a', name: '客户', kind: 'actor' }, { id: 'b', name: '平台', kind: 'object' }],
  messages: [
    { id: 'm1', fromId: 'a', toId: 'b', type: 'sync', label: '查询' },
    { id: 'm2', fromId: 'a', toId: 'b', type: 'async', label: '查询' },
  ],
}

it('prepares a separate rename draft and preserves endpoint IDs and the original for undo', () => {
  const plan = buildRenamePlan(source, { target: 'participant:0', oldName: '客户', newName: '用户' }, 'sequence')!
  expect(plan.source).toBe(source)
  expect(source.participants[0].name).toBe('客户')
  const draft = plan.draft as SequenceSpecDraft
  expect(draft.messages).toEqual(source.messages)
  expect(toSequenceJson(draft).messages[0].from).toBe('用户')
})

it('renames only the selected message and rejects wrong kinds, collisions and stale choices', () => {
  const choice = { target: 'message:1', oldName: '查询', newName: '获取' }
  const draft = buildRenamePlan(source, choice, 'sequence')!.draft as SequenceSpecDraft
  expect(draft.messages.map(m => m.label)).toEqual(['查询', '获取'])
  expect(buildRenamePlan(draft, choice, 'sequence')).toBeNull()
  expect(buildRenamePlan(source, choice, 'usecase')).toBeNull()
  expect(buildRenamePlan(source, { target: 'participant:0', oldName: '客户', newName: '平台' }, 'sequence')).toBeNull()
})

it('locates real draft IDs and expires review cards when diagram kind or draft changes', () => {
  const duplicate = structuredClone(source)
  duplicate.participants[1].name = '客户'
  expect(validateSequenceSpec(duplicate)).toContainEqual(expect.objectContaining({ level: 'error', targetId: 'b' }))
  expect(reviewTargets(source, '客户').map(t => t.id)).toEqual(['a'])
  expect(reviewTargets(source, '查询').map(t => t.id)).toEqual(['m1', 'm2'])
  const report: SkillReport = { skillId: 'uml-sequence-review', kind: 'sequence', source, sourceText: '', findings: [] }
  expect(reportIsCurrent(report, source, 'sequence', '')).toBe(true)
  expect(reportIsCurrent(report, source, 'er', '')).toBe(false)
  expect(reportIsCurrent(report, structuredClone(source), 'sequence', '')).toBe(false)
})
