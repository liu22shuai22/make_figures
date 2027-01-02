import { expect, it } from 'vitest'
import { encodeBackup, parseBackup } from './compareBackup'
import { availableName, type ProjectBackup, type ProjectPreview } from './compareProjects'
import { evidenceRows } from './compareReview'

function project(): ProjectBackup {
  const preview: ProjectPreview = {
    outcome: {
      kind: 'flow',
      spec: {
        title: '退款',
        nodes: [{ id: 'a', type: 'start', label: '审核' }, { id: 'b', type: 'end', label: '通知' }],
        edges: [{ from: 'a', to: 'b', label: '驳回' }],
      },
      positions: { a: { x: 30, y: 110 }, b: { x: 60, y: 330 } },
    },
  }
  return {
    format: 'semantic-sand-project', schema: 1, name: '退款',
    versions: [1, 2].map(version => ({
      version, savedAt: version,
      snapshot: {
        brief: { text: '驳回时通知买家', business: { roles: ['买家'], objects: [], steps: ['通知'], branches: ['驳回'] } },
        previews: [preview], selected: ['flow'],
        report: {
          diagrams: { flow: evidenceRows(preview.outcome) },
          findings: [{ category: 'uncertain', reason: '核对通知方式', source: '通知买家', evidence: [{ kind: 'flow', row: 3 }] }],
        },
      },
    })),
  }
}

it('preserves all saved revisions, coordinates and review evidence', () => {
  const backup = project()
  expect(parseBackup(encodeBackup(backup))).toEqual(backup)
})

it('rejects the entire backup when a later revision is missing or has stale evidence', () => {
  const backup = project()
  backup.versions[1].version = 3
  expect(() => parseBackup(encodeBackup(backup))).toThrow()
  backup.versions[1].version = 2
  backup.versions[1].snapshot.report!.findings[0].evidence[0].row = 99
  expect(() => parseBackup(encodeBackup(backup))).toThrow()
})

it('picks a free project name without splitting a character at the length limit', () => {
  expect(availableName('退款', new Set(['退款', '退款 (导入 1)']), '导入')).toBe('退款 (导入 2)')
  const name = '图'.repeat(52) + '📚'
  expect(availableName(name, new Set([name]), '导入')).toBe('图'.repeat(52) + ' (导入 1)')
})
