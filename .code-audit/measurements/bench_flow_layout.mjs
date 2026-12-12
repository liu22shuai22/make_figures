/**
 * Safe local micro-benchmark for layoutFlow (audit-only).
 * Protocol: geometric sizes, warm-up, 5 reps, correctness via node/edge counts + quality object.
 */
import { performance } from 'node:perf_hooks'
import { writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..', '..')
const runner = path.join(here, 'bench_flow_layout_runner.ts')

const result = spawnSync(
  'npx',
  ['--yes', 'tsx', runner],
  {
    cwd: path.join(root, 'frontend'),
    encoding: 'utf8',
    env: { ...process.env, AUDIT_OUT: path.join(here, 'flow_layout_bench.json'), AUDIT_COMMIT: process.env.AUDIT_COMMIT || '' },
    shell: true,
  },
)
process.stdout.write(result.stdout || '')
process.stderr.write(result.stderr || '')
if (result.status !== 0) process.exit(result.status ?? 1)
