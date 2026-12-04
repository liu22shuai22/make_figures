import { describe, expect, it } from 'vitest'
import { reorderMessagesByY } from './sequenceSpec'
import type { SequenceMessageDraft } from './types'

const messages: SequenceMessageDraft[] = [
  { id: 'm1', fromId: 'a', toId: 'b', label: 'one', type: 'sync' },
  { id: 'm2', fromId: 'b', toId: 'c', label: 'two', type: 'sync' },
  { id: 'm3', fromId: 'c', toId: 'b', label: 'three', type: 'return' },
]

describe('reorderMessagesByY', () => {
  it('returns null when order is unchanged', () => {
    const ys = [
      { index: 0, y: 1 },
      { index: 1, y: 2 },
      { index: 2, y: 3 },
    ]
    expect(reorderMessagesByY(messages, ys, 1, 2.1)).toBeNull()
  })

  it('moves a message past neighbors', () => {
    const ys = [
      { index: 0, y: 1 },
      { index: 1, y: 2 },
      { index: 2, y: 3 },
    ]
    const next = reorderMessagesByY(messages, ys, 0, 2.5)
    expect(next?.map((message) => message.id)).toEqual(['m2', 'm1', 'm3'])
  })
})
