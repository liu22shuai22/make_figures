import { describe, expect, it } from 'vitest'
import {
  WORKBENCH_DRAFT_VERSION,
  emptyWorkbenchSnapshot,
  isEmptyErSpec,
  isEmptyUcSpec,
  isEmptyWorkbenchSnapshot,
  parseWorkbenchDraft,
} from './workbenchDraft'

describe('workbenchDraft emptiness', () => {
  it('treats blank ER / usecase / sequence specs as empty', () => {
    const blank = emptyWorkbenchSnapshot('er')
    expect(isEmptyErSpec(blank.er.spec)).toBe(true)
    expect(isEmptyUcSpec(blank.usecase.spec)).toBe(true)
    expect(blank.sequence.spec.participants).toHaveLength(0)
    expect(isEmptyWorkbenchSnapshot(blank)).toBe(true)
  })

  it('accepts sequence diagramKind drafts', () => {
    const snapshot = emptyWorkbenchSnapshot('sequence')
    snapshot.sequence.describe = '登录交互'
    const parsed = parseWorkbenchDraft(JSON.stringify(snapshot))
    expect(parsed?.diagramKind).toBe('sequence')
    expect(parsed?.sequence.describe).toBe('登录交互')
  })

  it('marks snapshot non-empty when describe has text', () => {
    const snapshot = emptyWorkbenchSnapshot('usecase')
    snapshot.er.describe = '系统有学生与课程'
    expect(isEmptyWorkbenchSnapshot(snapshot)).toBe(false)
  })
})

describe('parseWorkbenchDraft', () => {
  it('accepts a minimal valid snapshot', () => {
    const raw = JSON.stringify({
      version: WORKBENCH_DRAFT_VERSION,
      updatedAt: 1,
      diagramKind: 'er',
      er: {
        spec: {
          title: '选课',
          entities: [{ id: 'e1', name: '学生', attrs: [{ id: 'a1', name: '学号', pk: true }] }],
          relations: [],
        },
        describe: '学生选课',
        sourceText: '学生选课',
        positionsById: { e1: [1, 2] },
      },
      usecase: {
        spec: { title: '', system: '', actors: [], useCases: [], links: [], dependencies: [] },
        describe: '',
      },
      renderStyle: { font: 'simsun', fontSize: 12, lineWidth: 1.2 },
      format: 'png',
      ratio: 'auto',
    })
    const parsed = parseWorkbenchDraft(raw)
    expect(parsed).not.toBeNull()
    expect(parsed?.diagramKind).toBe('er')
    expect(parsed?.er.spec.entities).toHaveLength(1)
    expect(parsed?.er.positionsById?.e1).toEqual([1, 2])
    expect(parsed?.er.sourceText).toBe('学生选课')
  })

  it('rejects wrong version or diagram kind', () => {
    expect(parseWorkbenchDraft(JSON.stringify({ version: 99, diagramKind: 'er' }))).toBeNull()
    expect(
      parseWorkbenchDraft(
        JSON.stringify({
          version: WORKBENCH_DRAFT_VERSION,
          diagramKind: 'unknown',
          er: { spec: { title: '', entities: [], relations: [] }, describe: '' },
          usecase: {
            spec: { title: '', system: '', actors: [], useCases: [], links: [], dependencies: [] },
            describe: '',
          },
        }),
      ),
    ).toBeNull()
  })

  it('rejects malformed entity attrs and relation ends', () => {
    const badEntity = {
      version: WORKBENCH_DRAFT_VERSION,
      diagramKind: 'er',
      er: {
        spec: {
          title: 'x',
          entities: [{ id: 'e1', name: '学生', attrs: [{ id: 'a1', name: '学号' }] }],
          relations: [],
        },
        describe: '',
      },
      usecase: {
        spec: { title: '', system: '', actors: [], useCases: [], links: [], dependencies: [] },
        describe: '',
      },
    }
    expect(parseWorkbenchDraft(JSON.stringify(badEntity))).toBeNull()
  })

  it('falls back to defaults for bad format / ratio / style', () => {
    const raw = JSON.stringify({
      version: WORKBENCH_DRAFT_VERSION,
      diagramKind: 'usecase',
      er: { spec: { title: '', entities: [], relations: [] }, describe: '' },
      usecase: {
        spec: {
          title: '借书',
          system: '图书系统',
          actors: [{ id: 'a1', name: '读者', kind: 'primary' }],
          useCases: [{ id: 'u1', name: '借书' }],
          links: [{ id: 'l1', actorId: 'a1', useCaseId: 'u1' }],
          dependencies: [],
        },
        describe: '读者借书',
      },
      renderStyle: { font: 'comic-sans', fontSize: 'big', lineWidth: null },
      format: 'gif',
      ratio: '21:9',
    })
    const parsed = parseWorkbenchDraft(raw)
    expect(parsed).not.toBeNull()
    expect(parsed?.format).toBe('png')
    expect(parsed?.ratio).toBe('auto')
    expect(parsed?.renderStyle.font).toBe('simsun')
  })
})
