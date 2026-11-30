const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const cache = new Map()
function load(name) {
  const file = path.join(__dirname, '../src', `${name}.ts`)
  if (cache.has(file)) return cache.get(file)
  const exports = {}
  cache.set(file, exports)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  vm.runInNewContext(code, { exports, structuredClone, crypto: require('node:crypto').webcrypto,
    require: dependency => load(dependency.replace('./', '')) })
  return exports
}
const { buildAttributePlan, buildDeleteAttributePlan } = load('assistantAttribute')
const { toJsonSpec } = load('spec')
const source = { title: 'school', entities: [{ id: 'student', name: 'Student', attrs: [{ id: 'pk', name: 'ID', pk: true }] }],
  relations: [{ id: 'takes', name: 'Takes', ends: [{ entityId: 'student', card: '1' }, { entityId: 'student', card: 'n' }], attrs: [] }] }
const choice = { target: 'entity:0', oldName: 'Student', newName: 'Enrollment date', pk: false }
const before = JSON.stringify(source)
const p = buildAttributePlan(source, choice)
assert.ok(p)
assert.equal(JSON.stringify(source), before)
assert.equal(p.draft.entities[0].attrs.length, 2)
assert.equal(p.draft.entities[0].attrs[1].pk, false)
assert.notEqual(p.draft.entities[0].attrs[1].id, 'pk')
assert.equal(p.draft.entities[0].attrs[0].pk, true)
assert.equal(p.draft.relations[0].ends[0].entityId, 'student')
assert.equal(toJsonSpec(p.draft).entities[0].attrs[1], 'Enrollment date')
assert.equal(JSON.stringify(p.source), before) // Undo restores this original snapshot.
assert.equal(buildAttributePlan(p.draft, choice), null)
assert.equal(buildAttributePlan(source, { ...choice, oldName: 'stale' }), null)
assert.equal(buildAttributePlan(source, { ...choice, newName: 'Other ID', pk: true }), null)
assert.equal(buildAttributePlan(source, { ...choice, target: 'actor:0' }), null)
const relation = buildAttributePlan(source, { target: 'relation:0', oldName: 'Takes', newName: 'Grade', pk: false })
assert.ok(relation)
assert.equal(relation.draft.relations[0].attrs[0].name, 'Grade')
assert.equal(buildAttributePlan(source, { target: 'relation:0', oldName: 'Takes', newName: 'Grade', pk: true }), null)
const full = structuredClone(source)
full.entities[0].attrs.push(...Array.from({ length: 11 }, (_, i) => ({ id: `a${i}`, name: `A${i}`, pk: false })))
assert.equal(buildAttributePlan(full, choice), null)
const noPk = structuredClone(source)
noPk.entities[0].attrs = []
const key = buildAttributePlan(noPk, { ...choice, newName: 'Key', pk: true })
assert.equal(key.draft.entities[0].attrs[0].pk, true)
console.log('Attribute checks passed: immutable proposal, IDs/references, export, undo snapshot, duplicate/limit/PK and stale protection.')

const deleteChoice = { target: 'entity:0:attr:1', oldName: 'Enrollment date', newName: '', owner: 'Student', pk: false }
const removed = buildDeleteAttributePlan(p.draft, deleteChoice)
assert.ok(removed)
assert.equal(removed.draft.entities[0].attrs.length, 1)
assert.equal(removed.draft.entities[0].attrs[0].id, 'pk')
assert.equal(removed.draft.entities[0].attrs[0].pk, true)
assert.equal(removed.draft.relations[0].ends[0].entityId, 'student')
assert.equal(p.draft.entities[0].attrs.length, 2)
assert.equal(JSON.stringify(removed.source), JSON.stringify(p.draft))
assert.equal(toJsonSpec(removed.draft).entities[0].attrs.length, 1)
assert.equal(buildDeleteAttributePlan(p.draft, { ...deleteChoice, target: 'entity:0:attr:0', oldName: 'ID' }), null)
assert.equal(buildDeleteAttributePlan(p.draft, { ...deleteChoice, oldName: 'stale' }), null)
assert.equal(buildDeleteAttributePlan(p.draft, { ...deleteChoice, owner: 'Wrong owner' }), null)
assert.equal(buildDeleteAttributePlan(p.draft, { ...deleteChoice, target: 'entity:0:attr:99' }), null)
const removeRelation = buildDeleteAttributePlan(relation.draft, { target: 'relation:0:attr:0', oldName: 'Grade', newName: '', owner: 'Takes', pk: false })
assert.ok(removeRelation)
assert.equal(removeRelation.draft.relations[0].attrs.length, 0)
assert.equal(removeRelation.source.relations[0].attrs[0].name, 'Grade')
console.log('Delete attribute checks passed: exact target, primary-key protection, preserved IDs/references, immutable source and undo snapshot.')

const { buildRenamePlan } = load('assistantRename')
const renamedOwner = buildRenamePlan(p.draft, { target: 'entity:0', oldName: 'Student', newName: 'Learner' }, 'er')
assert.ok(renamedOwner)
assert.equal(buildDeleteAttributePlan(renamedOwner.draft, deleteChoice), null)
const deletionAfterRename = buildDeleteAttributePlan(renamedOwner.draft, { ...deleteChoice, owner: 'Learner' })
assert.ok(deletionAfterRename)
assert.equal(deletionAfterRename.draft.entities[0].attrs.length, 1)
assert.equal(deletionAfterRename.draft.entities[0].name, 'Learner')
assert.equal(deletionAfterRename.source.entities[0].attrs.length, 2)
assert.equal(deletionAfterRename.source.entities[0].name, 'Learner')
assert.equal(deletionAfterRename.draft.relations[0].ends[0].entityId, 'student')
const usecase = { title: 'library', system: 'library', actors: [], useCases: [], links: [], dependencies: [] }
assert.equal(buildAttributePlan(usecase, choice), null)
assert.equal(buildDeleteAttributePlan(usecase, deleteChoice), null)
const cancelledProposal = buildAttributePlan(source, { ...choice, newName: 'Cancelled' })
assert.ok(cancelledProposal)
assert.equal(JSON.stringify(source), before)
console.log('Edit sequence checks passed: add -> rename -> delete, undo snapshot preserves prior rename, cancelled proposal and wrong diagram rejected.')
