const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const cache = new Map()
const disk = new Map()
function load(name) {
  if (cache.has(name)) return cache.get(name)
  const exports = {}
  cache.set(name, exports)
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', `${name}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  vm.runInNewContext(code, { exports, structuredClone, window: { localStorage: { setItem: (k,v) => disk.set(k,v), getItem: k => disk.get(k) ?? null, removeItem: k => disk.delete(k) } }, require: name => load(name.replace('./', '')) })
  return exports
}
const { emptyWorkbenchSnapshot, saveWorkbenchDraft, loadWorkbenchDraft, parseWorkbenchDraft } = load('workbenchDraft')
const draft = emptyWorkbenchSnapshot()
draft.er.spec.title = 'school'
draft.er.sourceText = '学生可以选课'
draft.usecase.sourceText = '读者可以借书'
assert.ok(saveWorkbenchDraft('alice', draft))
const restored = loadWorkbenchDraft('alice')
assert.equal(restored.er.sourceText, draft.er.sourceText)
assert.equal(restored.usecase.sourceText, draft.usecase.sourceText)
assert.equal(loadWorkbenchDraft('bob'), null)
delete draft.er.sourceText
delete draft.usecase.sourceText
const legacy = parseWorkbenchDraft(JSON.stringify(draft))
assert.equal(legacy.er.sourceText, '')
assert.equal(legacy.usecase.sourceText, '')
console.log('Source checks passed: draft persistence, separate diagram sources, account isolation and legacy recovery.')
