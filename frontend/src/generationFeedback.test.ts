import { describe, expect, it } from 'vitest'
import { hasLayoutConflicts, readAcceptance, readLayoutQuality } from './generationFeedback'

describe('readAcceptance', () => {
  it('accepts a valid acceptance payload', () => {
    const value = {
      status: 'accepted',
      scope: '结构与对象列表',
      findings: [
        {
          disposition: 'confirm',
          object: '学生',
          message: '请确认主键',
          evidence: '学号唯一',
          evidence_source: 'description',
        },
      ],
    }
    expect(readAcceptance(value)).toEqual(value)
  })

  it('rejects incomplete findings', () => {
    expect(
      readAcceptance({
        status: 'needs_confirm',
        scope: 'x',
        findings: [{ disposition: 'issue', object: '学生', message: '', evidence: 'e', evidence_source: 'draft' }],
      }),
    ).toBeUndefined()
  })
})

describe('layout quality', () => {
  it('parses finite non-negative metrics', () => {
    expect(
      readLayoutQuality({ overlaps: 0, hits: 1, crossings: null, labelConflicts: 2 }),
    ).toEqual({ overlaps: 0, hits: 1, crossings: null, labelConflicts: 2 })
    expect(readLayoutQuality({ overlaps: -1, hits: 0, crossings: 0, labelConflicts: 0 })).toBeUndefined()
  })

  it('detects conflicts only when a metric is positive', () => {
    expect(hasLayoutConflicts({ overlaps: 0, hits: 0, crossings: 0, labelConflicts: 0 })).toBe(false)
    expect(hasLayoutConflicts({ overlaps: 0, hits: null, crossings: 1, labelConflicts: 0 })).toBe(true)
    expect(hasLayoutConflicts(undefined)).toBe(false)
  })
})
