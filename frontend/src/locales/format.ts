/**
 * 文案模板的最小子集（ICU MessageFormat 风格）：
 *   {name}                              插值
 *   {flag, select, true{A} other{B}}    按取值选分支（布尔会先转成 "true"/"false"）
 *   {n, plural, =0{A} one{B} other{C}}  按数量选分支（=N 精确匹配，one 仅 n===1）
 * 字面量的 { } \ 用反斜杠转义：\{ \} \\
 */

export type MessageArg = string | number | boolean

type Part =
  | string
  | { kind: 'arg'; name: string }
  | { kind: 'select' | 'plural'; name: string; options: Map<string, Part[]> }

export function parseMessage(source: string): Part[] {
  let i = 0

  const fail = (why: string): never => {
    throw new Error(`Bad message (${why}) at ${i}: ${source}`)
  }

  function readUntil(stops: string): string {
    const start = i
    while (i < source.length && !stops.includes(source[i])) i++
    if (i >= source.length) fail(`expected one of "${stops}"`)
    return source.slice(start, i)
  }

  function parseSequence(insideOption: boolean): Part[] {
    const parts: Part[] = []
    let text = ''
    const flush = () => {
      if (text) parts.push(text)
      text = ''
    }
    while (i < source.length) {
      const ch = source[i]
      if (ch === '\\') {
        text += source[i + 1] ?? ''
        i += 2
      } else if (ch === '}') {
        if (!insideOption) fail('unexpected }')
        break
      } else if (ch === '{') {
        flush()
        parts.push(parseArgument())
      } else {
        text += ch
        i++
      }
    }
    flush()
    return parts
  }

  function parseArgument(): Part {
    i++ // {
    const name = readUntil(',}').trim()
    if (source[i] === '}') {
      i++
      return { kind: 'arg', name }
    }
    i++ // ,
    const kind = readUntil(',').trim()
    i++ // ,
    if (kind !== 'select' && kind !== 'plural') fail(`unknown type "${kind}"`)
    const options = new Map<string, Part[]>()
    for (;;) {
      while (/\s/.test(source[i] ?? '')) i++
      if (source[i] === '}') break
      const key = readUntil('{').trim()
      i++ // {
      options.set(key, parseSequence(true))
      if (source[i] !== '}') fail('unclosed option')
      i++ // }
    }
    i++ // closing }
    if (!options.has('other')) fail('missing "other" option')
    return { kind: kind as 'select' | 'plural', name, options }
  }

  const parts = parseSequence(false)
  if (i < source.length) fail('trailing input')
  return parts
}

function render(parts: Part[], args: Record<string, MessageArg>): string {
  let out = ''
  for (const part of parts) {
    if (typeof part === 'string') {
      out += part
    } else if (part.kind === 'arg') {
      out += String(args[part.name])
    } else if (part.kind === 'select') {
      const chosen = part.options.get(String(args[part.name])) ?? part.options.get('other')!
      out += render(chosen, args)
    } else {
      const n = Number(args[part.name])
      const chosen =
        part.options.get(`=${n}`) ?? (n === 1 ? part.options.get('one') : undefined) ?? part.options.get('other')!
      out += render(chosen, args)
    }
  }
  return out
}

/** 把一条模板编译成按位置传参的函数；参数名顺序来自 app.schema.json。 */
export function compileMessage(source: string, paramNames: readonly string[]): (...args: MessageArg[]) => string {
  const parts = parseMessage(source)
  return (...values) => {
    const args: Record<string, MessageArg> = {}
    paramNames.forEach((name, index) => {
      args[name] = values[index]
    })
    return render(parts, args)
  }
}

/** 模板里用到的占位符名字（含嵌套），用于校验各语言是否一致。 */
export function placeholderNames(source: string): Set<string> {
  const names = new Set<string>()
  const visit = (parts: Part[]) => {
    for (const part of parts) {
      if (typeof part === 'string') continue
      names.add(part.name)
      if (part.kind !== 'arg') for (const sub of part.options.values()) visit(sub)
    }
  }
  visit(parseMessage(source))
  return names
}
