// 重新生成 src/locales/appCopy.types.ts。用法：npm run locales:types
import fs from 'node:fs'
import en from '../src/locales/en/app.json'
import schema from '../src/locales/app.schema.json'
import { generateAppCopyTypes } from '../src/locales/typegen'

const out = new URL('../src/locales/appCopy.types.ts', import.meta.url)
fs.writeFileSync(out, generateAppCopyTypes(en, schema as never), 'utf8')
console.log('wrote', out.pathname)
