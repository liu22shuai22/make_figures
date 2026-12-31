import { describe, expect, it } from 'vitest'
import type { CompareOutcome } from './compareGenerate'
import { draftPreview, singleAdoption } from './compareDrafts'
import { SAMPLE_JSON } from './sample'
import { parseSpec } from './spec'
import { EMPTY_USECASE_SPEC } from './usecaseSpec'
import { EMPTY_SEQUENCE_SPEC } from './sequenceSpec'
import { signatureOf } from './spec'
import type { RenderResult } from './types'

const parsed = parseSpec(SAMPLE_JSON)
if (!parsed.ok) throw new Error(parsed.error)
const { spec } = parsed
const signature = signatureOf(spec)
const result: RenderResult = {
  format: 'png', ratio: 'auto', signature: signature + '|png', renderedAt: 1,
  overview: { filename: 'overview.png', url: 'data:image/png;base64,' }, entities: [],
}

describe('comparison drafts', () => {
  it('only reuses the image for the exact draft, including manual positions', () => {
    expect(draftPreview('', signature, result, [], undefined).imageUrl).toBe(result.overview.url)
    const moved = signatureOf(spec, { [spec.entities[0].name]: [4, 9] })
    expect(draftPreview('', moved, result, [], undefined).imageUrl).toBeUndefined()
    expect(draftPreview('', signatureOf({ ...spec, title: 'edited' }), result, [], undefined).imageUrl).toBeUndefined()
  })

  it('handles an unrendered draft with errors', () => {
    const draft = draftPreview('', signature, null, [{ level: 'error', message: 'invalid' }], undefined)
    expect(draft.error).toBe('invalid')
    expect(draft.imageUrl).toBeUndefined()
  })

  const previews: CompareOutcome[] = [
    { kind: 'er', spec, result },
    { kind: 'usecase', spec: EMPTY_USECASE_SPEC, result },
    { kind: 'sequence', spec: EMPTY_SEQUENCE_SPEC, result },
    { kind: 'flow', spec: { title: 'Review', nodes: [], edges: [] } },
  ]
  for (const preview of previews) {
    it('applies only ' + preview.kind + ' and its own source', () => {
      const { bundle, flow } = singleAdoption(preview, 'shared')
      expect(bundle.describe).toEqual({ [preview.kind]: 'shared' })
      if (preview.kind === 'flow') {
        expect(flow).toBe(preview.spec)
        expect(Object.keys(bundle)).toEqual(['describe'])
      } else {
        expect(flow).toBeUndefined()
        expect(Object.keys(bundle)).toEqual(['describe', preview.kind])
        expect(bundle[preview.kind]?.spec).toBe(preview.spec)
      }
    })
  }
})
