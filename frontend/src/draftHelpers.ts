/** 三种图草稿解析共用的小工具（不含 uid，避免共享计数器改变 id 序列）。 */

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const toText = (value: unknown): string => {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

export const charLength = (text: string) => Array.from(text).length

/** 新建实体 / 参与者等时用，保证名字初始不重复 */
export function uniqueName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base
  let index = 2
  while (taken.includes(`${base}${index}`)) index += 1
  return `${base}${index}`
}
