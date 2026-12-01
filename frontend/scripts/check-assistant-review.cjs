const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const cache = new Map()
function load(name) {
  if (cache.has(name)) return cache.get(name)
  const exports = {}
  cache.set(name, exports)
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', `${name}.ts`), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  vm.runInNewContext(code, { exports, structuredClone, require: name => load(name.replace('./', '')) })
  return exports
}
const { readSkillFindings, reviewTargets, reportIsCurrent } = load('assistantReview')
const er = { title: '', entities: [{id:'e',name:'学生',attrs:[{id:'a',name:'编号',pk:true}]}], relations:[{id:'r',name:'学生',attrs:[],ends:[]}] }
assert.equal(reviewTargets(er, '学生').length, 2)
assert.equal(reviewTargets(er, '编号')[0].id, 'a')
assert.equal(reviewTargets(er, '不存在').length, 0)
const uc = {title:'',system:'', actors:[{id:'actor', name:'读者',kind:'primary'}],useCases:[{id:'uc',name:'借书'}],links:[],dependencies:[]}
assert.equal(reviewTargets(uc, '读者')[0].id, 'actor')
assert.equal(reviewTargets(uc, '借书')[0].id, 'uc')
const report = {source:er,kind:'er',sourceText:'原文',token:'account-a',skillId:'er-design-review',findings:[]}
assert.equal(reportIsCurrent(report,er,'er','原文','account-a'),true)
assert.equal(reportIsCurrent(report,structuredClone(er),'er','原文','account-a'),false)
assert.equal(reportIsCurrent(report,er,'usecase','原文','account-a'),false)
assert.equal(reportIsCurrent(report,er,'er','其他原文','account-a'),false)
assert.equal(reportIsCurrent(report,er,'er','原文','account-b'),false)
assert.equal(readSkillFindings([{object:'x',disposition:'issue'}]), null)
assert.equal(readSkillFindings([]).length, 0)
console.log('Review checks passed: exact/ambiguous/missing targets, attributes, both kinds, stale draft/source/account guards and invalid payloads.')
