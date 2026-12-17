import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { appCopy } = require('../dist-app-copy.cjs') // fallback

function collectStrings(node, out = new Set()) {
  if (typeof node === 'string') {
    out.add(node)
    return out
  }
  if (typeof node === 'function') return out
  if (Array.isArray(node)) {
    for (const item of node) collectStrings(item, out)
    return out
  }
  if (node && typeof node === 'object') {
    for (const v of Object.values(node)) collectStrings(v, out)
  }
  return out
}

// dynamic import via ts - use raw file parse
const file = path.resolve(import.meta.dirname, '..', 'src', 'appLocale.ts')
const text = fs.readFileSync(file, 'utf8')
const enStart = text.indexOf('en: {')
const enEnd = text.lastIndexOf('} as const')
const enBlock = text.slice(enStart + 5, enEnd)
const enStrs = new Set()
const re = /'((?:\\'|[^'])*)'/g
let m
while ((m = re.exec(enBlock))) enStrs.add(m[1].replace(/\\'/g, "'"))
console.log('en strings', enStrs.size)