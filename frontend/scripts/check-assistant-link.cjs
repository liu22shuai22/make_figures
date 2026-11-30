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
const { buildUseCaseLinkPlan } = load('assistantUseCaseLink')
const { toUseCaseJson } = load('usecaseSpec')
const source = { title: 'orders', system: 'orders', actors: [{ id: 'u', name: 'User', kind: 'primary' }, { id: 'a', name: 'Admin', kind: 'secondary' }],
  useCases: [{ id: 'q', name: 'Query' }, { id: 'r', name: 'Review' }, { id: 'v', name: 'Verify' }],
  links: [{ id: 'l1', actorId: 'u', useCaseId: 'q' }, { id: 'l2', actorId: 'a', useCaseId: 'r' }],
  dependencies: [{ id: 'd1', kind: 'include', fromId: 'r', toId: 'v' }] }
const original = JSON.stringify(source)
const add = { target: 'link:add:1:0', oldName: 'Admin', newName: 'Query' }
const added = buildUseCaseLinkPlan(source, add)
assert.ok(added)
assert.equal(added.draft.links.length, 3)
assert.equal(JSON.stringify(source), original)
assert.equal(JSON.stringify(added.draft.dependencies), JSON.stringify(source.dependencies))
assert.equal(toUseCaseJson(added.draft).links[2].actor, 'Admin')
assert.equal(buildUseCaseLinkPlan(added.draft, add), null)
const deleted = buildUseCaseLinkPlan(added.draft, { ...add, target: 'link:delete:1:0' })
assert.ok(deleted)
assert.equal(JSON.stringify(deleted.draft), original)
assert.equal(JSON.stringify(deleted.source), JSON.stringify(added.draft))
assert.equal(buildUseCaseLinkPlan(source, { target: 'link:delete:1:1', oldName: 'Admin', newName: 'Review' }), null)
assert.equal(buildUseCaseLinkPlan(source, { ...add, oldName: 'Stale name' }), null)
assert.equal(buildUseCaseLinkPlan(source, { ...add, target: 'link:add:99:0' }), null)
assert.equal(buildUseCaseLinkPlan({ title: 'er', entities: [], relations: [] }, add), null)
const caseOrphan = structuredClone(added.draft)
caseOrphan.links = caseOrphan.links.filter(l => l.id !== 'l1')
assert.equal(buildUseCaseLinkPlan(caseOrphan, { ...add, target: 'link:delete:1:0' }), null)
console.log('Association checks passed: immutable suggestions, add/delete inverse, IDs/dependencies, export, duplicate/missing/stale targets and isolated nodes.')

const { buildUseCaseNodePlan } = load('assistantUseCaseLink')
for (const [target, oldName, newName] of [['node:actor:0', 'Query', 'Reviewer'], ['node:usecase:1', 'Admin', 'Renewal review']]) {
  const plan = buildUseCaseNodePlan(source, { target, oldName, newName, actorKind: 'secondary' })
  assert.ok(plan)
  assert.equal(JSON.stringify(source), original)
  assert.equal(plan.draft.links.length, source.links.length + 1)
  assert.equal(JSON.stringify(plan.draft.dependencies), JSON.stringify(source.dependencies))
  assert.equal(JSON.stringify(plan.source), original)
  const last = plan.draft.links.at(-1)
  assert.ok(plan.draft.actors.some(a => a.id === last.actorId))
  assert.ok(plan.draft.useCases.some(c => c.id === last.useCaseId))
  assert.equal(buildUseCaseNodePlan(plan.draft, { target, oldName, newName, actorKind: 'primary' }), null)
}
assert.equal(buildUseCaseNodePlan(source, { target: 'node:actor:0', oldName: 'stale', newName: 'New actor', actorKind: 'primary' }), null)
assert.equal(buildUseCaseNodePlan(source, { target: 'node:usecase:99', oldName: 'Admin', newName: 'New case', actorKind: 'primary' }), null)
console.log('Node checks passed: new IDs, valid association, role, immutable source/undo snapshot, collision and stale peer protection.')
