import { describe, expect, it } from 'vitest'
import typesSource from './appCopy.types.ts?raw'
import schema from './app.schema.json'
import enApp from './en/app.json'
import enWelcome from './en/welcome.json'
import jaApp from './ja/app.json'
import jaWelcome from './ja/welcome.json'
import zhApp from './zh/app.json'
import zhWelcome from './zh/welcome.json'
import { compileMessage, parseMessage, placeholderNames } from './format'
import { generateAppCopyTypes } from './typegen'
import type { AppSchema } from './build'

const appSchema = schema as unknown as AppSchema

type Json = string | number | boolean | Json[] | { [key: string]: Json }

/** 把文案树摊平成 路径 → 叶子（数组按下标展开，路径用 / 连接）。 */
function leaves(node: Json, path: string[] = [], out = new Map<string, Json>()) {
  if (Array.isArray(node)) node.forEach((v, i) => leaves(v, [...path, String(i)], out))
  else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) leaves(v, [...path, k], out)
  else out.set(path.join('/'), node)
  return out
}

describe('message format', () => {
  const fmt = (msg: string, names: string[], ...args: (string | number | boolean)[]) => compileMessage(msg, names)(...args)

  it('interpolates named arguments by position', () => {
    expect(fmt('{b} then {a}', ['a', 'b'], 'A', 'B')).toBe('B then A')
  })

  it('selects by string and boolean values', () => {
    const msg = '{rendered, select, true{图} other{规格}}'
    expect(fmt(msg, ['rendered'], true)).toBe('图')
    expect(fmt(msg, ['rendered'], false)).toBe('规格')
    expect(fmt('{m, select, merge{合并} other{替换}}', ['m'], 'x')).toBe('替换')
  })

  it('handles plural with exact matches, one and other', () => {
    const msg = '{n, plural, =0{none} one{one} other{{n} items}}'
    expect(fmt(msg, ['n'], 0)).toBe('none')
    expect(fmt(msg, ['n'], 1)).toBe('one')
    expect(fmt(msg, ['n'], 5)).toBe('5 items')
    expect(fmt('turn{n, plural, =1{} other{s}}', ['n'], 1)).toBe('turn')
  })

  it('supports escapes for literal braces and backslashes', () => {
    expect(fmt('\\{x\\} \\\\ {x}', ['x'], 'v')).toBe('{x} \\ v')
  })

  it('rejects malformed templates', () => {
    expect(() => parseMessage('{n, plural, =1{a}}')).toThrow(/other/)
    expect(() => parseMessage('{n')).toThrow()
    expect(() => parseMessage('oops}')).toThrow()
  })

  it('lists placeholders including nested ones', () => {
    expect([...placeholderNames('{a} {b, select, x{{c}} other{d}}')].sort()).toEqual(['a', 'b', 'c'])
  })
})

describe('app copy files', () => {
  const en = leaves(enApp as Json)
  const zh = leaves(zhApp as Json)

  it('zh and en define exactly the same keys', () => {
    expect([...zh.keys()].sort()).toEqual([...en.keys()].sort())
  })

  it('every templated entry exists in both languages and only uses declared parameters', () => {
    for (const [path, params] of Object.entries(appSchema.fns)) {
      const declared = new Set(params.map(([name]) => name))
      for (const [lang, tree] of [['zh', zh], ['en', en]] as const) {
        const msg = tree.get(path)
        expect(typeof msg, `${lang}:${path} must be a string`).toBe('string')
        for (const name of placeholderNames(msg as string)) {
          expect(declared.has(name), `${lang}:${path} uses undeclared {${name}}`).toBe(true)
        }
      }
    }
  })

  it('plain strings do not look like unregistered templates', () => {
    for (const [lang, tree] of [['zh', zh], ['en', en]] as const) {
      for (const [path, value] of tree) {
        if (typeof value !== 'string' || appSchema.fns[path]) continue
        expect(/\{\w+(,|\})/.test(value), `${lang}:${path} has {placeholder} but is not in app.schema.json`).toBe(false)
      }
    }
  })

  it('code-level functions are not duplicated in the JSON', () => {
    for (const path of Object.keys(appSchema.codeFns)) {
      expect(en.has(path)).toBe(false)
      expect(zh.has(path)).toBe(false)
    }
  })

  it('the generated AppCopy type is up to date (run npm run locales:types)', () => {
    // Windows checkout may store CRLF while the generator emits LF
    expect(typesSource.replace(/\r\n/g, '\n')).toBe(generateAppCopyTypes(enApp, appSchema))
  })
})

describe('welcome copy files', () => {
  it('zh and en define exactly the same keys', () => {
    expect([...leaves(zhWelcome as Json).keys()].sort()).toEqual([...leaves(enWelcome as Json).keys()].sort())
  })
})

describe('ja copy files', () => {
  it('ja and en define exactly the same keys', () => {
    expect([...leaves(jaApp as Json).keys()].sort()).toEqual([...leaves(enApp as Json).keys()].sort())
    expect([...leaves(jaWelcome as Json).keys()].sort()).toEqual([...leaves(enWelcome as Json).keys()].sort())
  })

  it('ja values keep the same kind as en', () => {
    for (const [name, overlay, base] of [
      ['app', jaApp, enApp],
      ['welcome', jaWelcome, enWelcome],
    ] as const) {
      const baseLeaves = leaves(base as Json)
      for (const [path, value] of leaves(overlay as Json)) {
        expect(baseLeaves.has(path), `ja/${name}.json has unknown key ${path}`).toBe(true)
        expect(typeof value).toBe(typeof baseLeaves.get(path))
      }
    }
  })

  it('templated ja entries only use declared parameters', () => {
    for (const [path, value] of leaves(jaApp as Json)) {
      const params = appSchema.fns[path]
      if (!params || typeof value !== 'string') continue
      const declared = new Set(params.map(([name]) => name))
      for (const name of placeholderNames(value)) expect(declared.has(name), `ja:${path} uses undeclared {${name}}`).toBe(true)
    }
  })
})
