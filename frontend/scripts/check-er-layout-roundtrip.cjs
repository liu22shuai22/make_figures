const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const cache = new Map()
const storage = new Map()
const localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) }
function load(name) {
  if (cache.has(name)) return cache.get(name)
  const exports = {}; cache.set(name, exports)
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src', `${name}.ts`), 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
  }).outputText
  vm.runInNewContext(code, {exports, structuredClone, localStorage, window: {localStorage}, require: n => load(n.replace('./',''))})
  return exports
}
const {parseSpec, toJsonSpec, attributePoints, positionsByName, signatureOf} = load('spec')
const plain = x => JSON.parse(JSON.stringify(x))
const raw = {title:'往返验证', entities:[{name:'甲',attrs:['*编号']},{name:'乙',attrs:['*编号']}],
  relations:[{name:'关联', entities:['甲','乙'],card:['1','n'],attrs:['日期','状态']}],
  positions:{甲:[0,0],乙:[3,0]}, relationPositions:[[1.5,0]], attributePositions:[[[1,1],[2,1]]]}
const first = parseSpec(raw)
assert.equal(first.ok,true)
const encode = parsed => toJsonSpec(parsed.spec,positionsByName(parsed.spec.entities,parsed.positionsById),
  parsed.spec.relations.map(r=>parsed.relationPositionsById?.[r.id]??null),attributePoints(parsed.spec,parsed.attributePositionsById))
assert.deepEqual(plain(encode(first)),raw)
assert.deepEqual(plain(encode(parseSpec(plain(encode(first))))),raw)
const old = {...raw}; delete old.attributePositions
assert.equal(parseSpec(old).attributePositionsById,undefined)
for (const bad of [[],[[]],[[[NaN,0],[2,1]]],[[[true,0],[2,1]]],[[[49,0],[2,1]]]]) {
  const result = parseSpec({...raw, attributePositions:bad})
  assert.equal(result.ok,true); assert.equal(result.attributePositionsById,undefined)
  assert(result.notices.some(n=>n.includes('属性布局坐标无效')))
}
assert.notEqual(signatureOf(first.spec,raw.positions,raw.relationPositions,raw.attributePositions),
  signatureOf(first.spec,raw.positions,raw.relationPositions,[[[1,2],[2,1]]]))
console.log('E-R layout JSON round-trip, old JSON, invalid coordinates and signature checks passed.')
const {emptyWorkbenchSnapshot,saveWorkbenchDraft,loadWorkbenchDraft} = load('workbenchDraft')
const snapshot = emptyWorkbenchSnapshot('er')
snapshot.er = {spec:first.spec,describe:'',positionsById:first.positionsById,
  relationPositionsById:first.relationPositionsById,attributePositionsById:first.attributePositionsById}
assert.equal(saveWorkbenchDraft('layout-test',snapshot),true)
const restored = loadWorkbenchDraft('layout-test')
assert(restored)
assert.deepEqual(plain(restored.er.attributePositionsById),plain(first.attributePositionsById))
assert.deepEqual(plain(encode({ok:true,...restored.er})),raw)
assert.equal(loadWorkbenchDraft('different-user'),null)
console.log('Saved draft reload and account isolation checks passed (storage-level test, no browser mock HTTP).')
