import fs from 'node:fs'
import path from 'node:path'

const file = path.resolve(import.meta.dirname, '..', 'src', 'appLocale.ts')
const t = fs.readFileSync(file, 'utf8')
const start = t.indexOf('en: {')
const end = t.lastIndexOf('} as const')
const block = t.slice(start, end)
const strs = []
const re = /'((?:\\'|[^'])*)'/g
let m
while ((m = re.exec(block))) strs.push(m[1].replace(/\\'/g, "'"))
const u = [...new Set(strs)].sort()
console.log('count', u.length)
for (const s of u) console.log(JSON.stringify(s))