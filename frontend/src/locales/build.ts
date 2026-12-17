import { compileMessage, type MessageArg } from './format'

export interface AppSchema {
  /** 带变量的文案：路径（用 / 连接）→ [参数名, TS 类型][] */
  fns: Record<string, [string, string][]>
  /** 以任意字符串为键、按键取值的字典（不是固定字段的对象） */
  records: string[]
  /** 不随语言变化、写在代码里的函数（如时长格式化） */
  codeFns: Record<string, [string, string][]>
}

type Impl = (...args: never[]) => unknown

function setPath(root: Record<string, unknown>, path: string, value: unknown) {
  const keys = path.split('/')
  let cursor = root
  for (const key of keys.slice(0, -1)) {
    const next = cursor[key]
    if (!next || typeof next !== 'object') throw new Error(`codeFn path not found: ${path}`)
    cursor = next as Record<string, unknown>
  }
  cursor[keys[keys.length - 1]] = value
}

/**
 * 把 JSON 文案树还原成界面用的对象：
 * schema.fns 里列出的路径变成按位置传参的函数，其余保持原样。
 */
export function buildCopy<T>(tree: unknown, schema: AppSchema, codeFns: Record<string, Impl>): T {
  const walk = (node: unknown, path: string[]): unknown => {
    const key = path.join('/')
    if (typeof node === 'string') {
      const sig = schema.fns[key]
      if (!sig) return node
      return compileMessage(
        node,
        sig.map(([name]) => name),
      ) as (...args: MessageArg[]) => string
    }
    if (Array.isArray(node)) return node.map((item, index) => walk(item, [...path, String(index)]))
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(node)) out[k] = walk(v, [...path, k])
      return out
    }
    return node
  }
  const built = walk(tree, []) as Record<string, unknown>
  for (const [path, impl] of Object.entries(codeFns)) setPath(built, path, impl)
  return built as T
}
