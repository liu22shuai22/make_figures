import { describe, expect, it } from 'vitest'
import examples from '../../tests/fixtures/flow_business.json'
import { asFlowSpec } from './flowSpec'
import { layoutFlow, flowLayoutQuality } from './flowLayout'

describe('business flow acceptance', () => {
  for (const example of examples) {
    it(`preserves the workflow and avoids visual conflicts for ${example.title}`, () => {
      const spec = asFlowSpec(example)!
      expect(spec).not.toBeNull()
      const snapshot = JSON.stringify(spec)
      const result = layoutFlow(spec, 10.5)
      expect(result.nodes).toHaveLength(spec.nodes.length)
      expect(result.edges).toHaveLength(spec.edges.length)
      expect(JSON.stringify(spec)).toBe(snapshot)
      const quality = flowLayoutQuality(result)
      console.info(example.title, quality)
      expect(quality).toEqual({ crossings: 0, overlaps: 0, labelConflicts: 0, nodePenetrations: 0 })
    })
  }
})
