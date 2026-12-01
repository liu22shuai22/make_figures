const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const exportsObject = {}
const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/generationFeedback.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText
vm.runInNewContext(code, { exports: exportsObject })
const { readAcceptance, readLayoutQuality, hasLayoutConflicts } = exportsObject
const finding = { disposition: 'issue', object: '教师', message: '请核对是否遗漏', evidence: '实体包括学生、教师', evidence_source: 'description' }
const report = { status: 'needs_confirm', scope: '只检查明确对象', findings: [finding] }
assert.equal(readAcceptance(report), report)
assert.equal(readAcceptance({ ...report, findings: Array(8).fill(finding) }).findings.length, 8)
for (const invalid of [null, {}, { ...report, status: 'success' }, { ...report, findings: [null] },
  { ...report, findings: [{ ...finding, evidence: '' }] }]) assert.equal(readAcceptance(invalid), undefined)
const unknown = { overlaps: null, hits: null, crossings: null, labelConflicts: null }
assert.equal(readLayoutQuality(unknown), unknown)
assert.equal(hasLayoutConflicts(unknown), false)
assert.equal(hasLayoutConflicts({ ...unknown, crossings: 2 }), true)
assert.equal(hasLayoutConflicts({ overlaps: 0, hits: 0, crossings: 0, labelConflicts: 0 }), false)
for (const invalid of [null, {}, { ...unknown, hits: -1 }, { ...unknown, hits: NaN }, { ...unknown, hits: '0' }]) {
  assert.equal(readLayoutQuality(invalid), undefined)
}
console.log('Generation feedback checks passed: preserved evidence, no silent truncation, invalid payloads and unknown/conflicting layout counts.')
