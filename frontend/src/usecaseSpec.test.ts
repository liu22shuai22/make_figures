import { describe, expect, it } from 'vitest'
import { keepUseCaseLayout } from './usecaseSpec'
import type { UseCaseSpecDraft } from './types'

const sample: UseCaseSpecDraft = {
  title: '图书借阅系统',
  system: '图书借阅系统',
  actors: [
    { id: 'a1', name: '读者', kind: 'primary' },
    { id: 'a2', name: '管理员', kind: 'secondary' },
  ],
  useCases: [
    { id: 'u1', name: '借书' },
    { id: 'u2', name: '还书' },
    { id: 'u3', name: '查询馆藏' },
    { id: 'u4', name: '验证身份' },
    { id: 'u5', name: '续借' },
  ],
  links: [
    { id: 'l1', actorId: 'a1', useCaseId: 'u1' },
    { id: 'l2', actorId: 'a1', useCaseId: 'u2' },
    { id: 'l3', actorId: 'a1', useCaseId: 'u3' },
    { id: 'l4', actorId: 'a1', useCaseId: 'u5' },
    { id: 'l5', actorId: 'a2', useCaseId: 'u1' },
    { id: 'l6', actorId: 'a2', useCaseId: 'u2' },
    { id: 'l7', actorId: 'a2', useCaseId: 'u3' },
  ],
  dependencies: [
    { id: 'd1', kind: 'include', fromId: 'u1', toId: 'u4' },
    { id: 'd2', kind: 'include', fromId: 'u2', toId: 'u4' },
  ],
}

describe('keepUseCaseLayout', () => {
  it('keeps old nodes and places a newly linked use case beside its actor', () => {
    const previous = {
      读者: [-1.425, 2.79] as [number, number],
      管理员: [6.925, 2.79] as [number, number],
      借书: [1.995, 1.26] as [number, number],
      还书: [1.995, 2.43] as [number, number],
      查询馆藏: [1.4, 3.6] as [number, number],
      验证身份: [3.625, 2.185] as [number, number],
      续借: [1.4, 4.77] as [number, number],
    }
    const draft: UseCaseSpecDraft = {
      ...sample,
      useCases: [...sample.useCases, { id: 'u6', name: '预约图书' }],
      links: [...sample.links, { id: 'l8', actorId: 'a1', useCaseId: 'u6' }],
      dependencies: [...sample.dependencies, { id: 'd3', kind: 'include', fromId: 'u6', toId: 'u4' }],
    }
    const placed = keepUseCaseLayout(sample, draft, previous)
    expect(placed).toBeTruthy()
    expect(placed?.['借书']).toEqual(previous['借书'])
    expect(placed?.['预约图书']?.[0]).toBeCloseTo(-0.525)
    expect(placed?.['预约图书']?.[1]).toBeCloseTo(1.49)
  })
})
