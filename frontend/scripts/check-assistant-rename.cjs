const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const output = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/assistantRename.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText
const sandbox = { exports: {}, structuredClone }
vm.runInNewContext(output, sandbox)
const { buildRenamePlan } = sandbox.exports
const er = { title: 'school', entities: [
  { id: 'student', name: 'Student', attrs: [{ id: 'pk', name: 'ID', pk: true }] },
  { id: 'course', name: 'Course', attrs: [] },
], relations: [{ id: 'takes', name: 'Takes', attrs: [], ends: [{ entityId: 'student', card: 'm' }, { entityId: 'course', card: 'n' }] }] }
const plan = buildRenamePlan(er, { target: 'entity:0', oldName: 'Student', newName: 'Learner' }, 'er')
assert.equal(er.entities[0].name, 'Student')
assert.equal(plan.draft.entities[0].name, 'Learner')
assert.equal(plan.draft.relations[0].ends[0].entityId, 'student')
assert.equal(plan.source, er)
assert.equal(plan.draft.entities[0].id, 'student')
const attr = buildRenamePlan(er, { target: 'entity:0:attr:0', oldName: 'ID', newName: 'Number' }, 'er')
assert.equal(attr.draft.entities[0].attrs[0].pk, true)
assert.equal(attr.draft.entities[0].attrs[0].id, 'pk')
assert.equal(buildRenamePlan(er, { target: 'entity:0', oldName: 'Student', newName: 'Course' }, 'er'), null)
assert.equal(buildRenamePlan(er, { target: 'entity:0', oldName: 'stale', newName: 'Learner' }, 'er'), null)
assert.equal(buildRenamePlan(er, { target: 'entity:99', oldName: 'Student', newName: 'Learner' }, 'er'), null)
assert.equal(buildRenamePlan(er, { target: 'entity:0', oldName: 'Student', newName: '*Primary' }, 'er'), null)
const uc = { title: 'library', system: 'library', actors: [{ id: 'reader', name: 'Reader', kind: 'primary' }],
  useCases: [{ id: 'borrow', name: 'Borrow' }, { id: 'verify', name: 'Verify' }],
  links: [{ id: 'link', actorId: 'reader', useCaseId: 'borrow' }],
  dependencies: [{ id: 'include', kind: 'include', fromId: 'borrow', toId: 'verify' }] }
for (const [target, oldName, newName] of [['actor:0', 'Reader', 'Member'], ['usecase:0', 'Borrow', 'Checkout']]) {
  const p = buildRenamePlan(uc, { target, oldName, newName }, 'usecase')
  assert.ok(p)
  assert.equal(p.draft.links[0].useCaseId, 'borrow')
  assert.equal(p.draft.links[0].actorId, 'reader')
  assert.equal(p.draft.dependencies[0].fromId, 'borrow')
  const inverse = buildRenamePlan(p.draft, { target, oldName: newName, newName: oldName }, 'usecase')
  assert.equal(JSON.stringify(inverse.draft), JSON.stringify(uc))
}
assert.equal(buildRenamePlan(uc, { target: 'actor:0', oldName: 'Reader', newName: 'Borrow' }, 'usecase'), null)
console.log('Rename draft checks passed: IDs, references, PKs, collision/stale protection and inverse rename.')
