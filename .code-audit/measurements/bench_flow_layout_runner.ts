import { performance } from 'node:perf_hooks'
import { writeFileSync } from 'node:fs'
import { layoutFlow, flowLayoutQuality } from '../../frontend/src/flowLayout'
import type { FlowSpec, NodeKind } from '../../frontend/src/flowSpec'

const sizes = [4, 8, 12, 16]
const reps = 5
const warmup = 1
const fontSize = 10.5

function buildSpec(n: number): FlowSpec {
  const nodes: FlowSpec['nodes'] = []
  const edges: FlowSpec['edges'] = []
  nodes.push({ id: 'n0', label: '开始', type: 'start' })
  for (let i = 1; i < n - 1; i++) {
    const type: NodeKind = i % 4 === 1 ? 'decision' : 'process'
    nodes.push({ id: `n${i}`, label: `步骤${i}`, type })
  }
  nodes.push({ id: `n${n - 1}`, label: '结束', type: 'end' })
  for (let i = 0; i < n - 1; i++) {
    edges.push({ from: `n${i}`, to: `n${i + 1}`, label: i % 3 === 1 ? '是' : '' })
  }
  if (n >= 6) edges.push({ from: `n${n - 2}`, to: 'n1', label: '重试' })
  return { title: `bench-${n}`, nodes, edges }
}

const samples: Array<Record<string, unknown>> = []
const summary: Array<Record<string, unknown>> = []

for (const n of sizes) {
  const spec = buildSpec(n)
  for (let w = 0; w < warmup; w++) layoutFlow(spec, fontSize)
  const times: number[] = []
  let ok = true
  for (let r = 0; r < reps; r++) {
    const t0 = performance.now()
    const layout = layoutFlow(spec, fontSize)
    const t1 = performance.now()
    const q = flowLayoutQuality(layout)
    if (layout.nodes.length !== n) ok = false
    if (typeof q.crossings !== 'number') ok = false
    times.push(t1 - t0)
    samples.push({
      n,
      m: spec.edges.length,
      rep: r,
      ms: t1 - t0,
      quality: q,
      routedEdges: layout.edges.length,
    })
  }
  const sorted = [...times].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  const row = {
    n,
    edges: spec.edges.length,
    median_ms: Number(median.toFixed(3)),
    min_ms: Number(sorted[0].toFixed(3)),
    max_ms: Number(sorted[sorted.length - 1].toFixed(3)),
    ok,
  }
  summary.push(row)
  console.log(JSON.stringify(row))
}

const out = {
  commit: process.env.AUDIT_COMMIT || null,
  entry: 'frontend/src/flowLayout.ts::layoutFlow',
  sizes,
  reps,
  warmup,
  environment: { platform: process.platform, node: process.version },
  summary,
  samples,
}
writeFileSync(process.env.AUDIT_OUT || 'flow_layout_bench.json', JSON.stringify(out, null, 2))
