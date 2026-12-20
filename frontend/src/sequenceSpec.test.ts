import { describe, expect, it } from 'vitest'
import { moveSequenceMessage } from './sequenceSpec'
import type { SequenceMessageDraft } from './types'

const messages: SequenceMessageDraft[] = [
  { id: 'm1', fromId: 'a', toId: 'b', label: 'one', type: 'sync' },
  { id: 'm2', fromId: 'b', toId: 'c', label: 'two', type: 'sync' },
  { id: 'm3', fromId: 'c', toId: 'b', label: 'three', type: 'return' },
]

describe('moveSequenceMessage', () => {
  it('returns null when the target slot is out of range', () => {
    expect(moveSequenceMessage(messages, 0, -1)).toBeNull()
    expect(moveSequenceMessage(messages, 2, 1)).toBeNull()
  })

  it('swaps a message with its neighbor', () => {
    expect(moveSequenceMessage(messages, 0, 1)?.map((message) => message.id)).toEqual(['m2', 'm1', 'm3'])
    expect(moveSequenceMessage(messages, 2, -1)?.map((message) => message.id)).toEqual(['m1', 'm3', 'm2'])
  })
})
