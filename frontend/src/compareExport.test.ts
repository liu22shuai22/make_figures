import { expect, it } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { buildArchive } from './compareExport'
import { layoutFlow } from './flowLayout'
import { DEFAULT_RENDER_STYLE } from './types'
import type { FlowSpec } from './flowSpec'

it('packs the selected previews, source and report with readable Chinese text', async () => {
  const spec: FlowSpec = {
    title: '退款流程',
    nodes: [{ id: 'a', label: '申请', type: 'start' }, { id: 'b', label: '结束', type: 'end' }],
    edges: [{ from: 'a', to: 'b', label: '通过' }],
  }
  const layout = layoutFlow(spec, DEFAULT_RENDER_STYLE.fontSize)
  const bytes = await buildArchive([{ outcome: { kind: 'flow', spec }, layout }], '退款需求', '需复核', new AbortController().signal)
  const files = unzipSync(bytes)
  expect(Object.keys(files).sort()).toEqual(['flow.svg', 'requirements.txt', 'review.txt'])
  expect(strFromU8(files['requirements.txt'])).toBe('退款需求')
  expect(strFromU8(files['review.txt'])).toBe('需复核')
  expect(strFromU8(files['flow.svg'])).toContain('通过')
  expect(strFromU8(files['flow.svg'])).toContain('退款流程')
})

it('does not save incomplete or cancelled exports', async () => {
  const task = new AbortController()
  task.abort()
  await expect(buildArchive([], '需求', undefined, task.signal)).rejects.toMatchObject({ name: 'AbortError' })
})
