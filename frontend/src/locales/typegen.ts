import type { AppSchema } from './build'

const IDENT = /^[A-Za-z_$][\w$]*$/

function key(name: string) {
  return IDENT.test(name) ? name : JSON.stringify(name)
}

function fnType(params: [string, string][]) {
  return `(${params.map(([name, type]) => `${name}: ${type}`).join(', ')}) => string`
}

function typeOf(node: unknown, path: string[], schema: AppSchema, indent: string): string {
  const id = path.join('/')
  if (typeof node === 'string') return schema.fns[id] ? fnType(schema.fns[id]) : 'string'
  if (typeof node === 'number') return 'number'
  if (typeof node === 'boolean') return 'boolean'
  if (Array.isArray(node)) {
    if (node.length === 0) return 'never[]'
    const shapes = new Set(node.map((item, i) => typeOf(item, [...path, String(i)], schema, indent)))
    // 元素同构时用第一个元素的类型；字符串数组即 string[]
    return `${[...shapes][0]}[]`
  }
  if (node && typeof node === 'object') {
    if (schema.records.includes(id)) return 'Record<string, string>'
    const inner = indent + '  '
    const lines = Object.entries(node).map(([k, v]) => `${inner}${key(k)}: ${typeOf(v, [...path, k], schema, inner)}`)
    for (const [codePath, params] of Object.entries(schema.codeFns)) {
      const parts = codePath.split('/')
      if (parts.slice(0, -1).join('/') === id) lines.push(`${inner}${key(parts[parts.length - 1])}: ${fnType(params)}`)
    }
    return `{\n${lines.join('\n')}\n${indent}}`
  }
  throw new Error(`unsupported value at ${id}`)
}

/** 由英文文案树 + schema 生成 AppCopy 类型声明（见 scripts/gen-locale-types.ts）。 */
export function generateAppCopyTypes(en: unknown, schema: AppSchema): string {
  return [
    '// 自动生成：npm run locales:types（由 locales/en/app.json 与 app.schema.json 得出）。请勿手改。',
    `export type AppCopy = ${typeOf(en, [], schema, '')}`,
    '',
  ].join('\n')
}
