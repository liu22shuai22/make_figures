/** Escape text before it is interpolated into preview HTML. */
export function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

const FENCE = /^```([A-Za-z0-9_+-]*)\s*$/
const HEADING = /^(#{1,6})\s+(.*)$/
const UL = /^\s*[-*+]\s+/
const OL = /^\s*\d+[.)]\s+/
const QUOTE = /^\s*>/
const HR = /^\s*([-*_])\1{2,}\s*$/
const TABLE_SEP = /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/

function isWordChar(value: string | undefined) {
  return Boolean(value && /[A-Za-z0-9_]/.test(value))
}

function safeHref(raw: string) {
  const href = raw.trim()
  if (!href || /[\s<>]/.test(href)) return null
  const lower = href.toLowerCase()
  if (lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('mailto:')) {
    return href
  }
  return null
}

function findClosing(text: string, mark: string, from: number) {
  let index = from
  while (index < text.length) {
    const found = text.indexOf(mark, index)
    if (found < 0) return -1
    if (mark === '*' && text[found + 1] === '*') {
      index = found + 2
      continue
    }
    if (mark === '_' && text[found + 1] === '_') {
      index = found + 2
      continue
    }
    return found
  }
  return -1
}

/** Render a subset of CommonMark / GFM inline syntax into escaped HTML. */
export function renderInline(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1)
      if (end > i) {
        out += `<code>${escapeHtml(text.slice(i + 1, end))}</code>`
        i = end + 1
        continue
      }
    }

    if (text[i] === '[') {
      const close = text.indexOf('](', i + 1)
      const end = close > i ? text.indexOf(')', close + 2) : -1
      if (close > i && end > close) {
        const href = safeHref(text.slice(close + 2, end))
        const label = text.slice(i + 1, close)
        if (href) {
          out += `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${renderInline(label)}</a>`
        } else {
          out += escapeHtml(text.slice(i, end + 1))
        }
        i = end + 1
        continue
      }
    }

    const boldMark = text.startsWith('**', i) ? '**' : text.startsWith('__', i) ? '__' : ''
    if (boldMark) {
      const end = text.indexOf(boldMark, i + 2)
      if (end > i + 2) {
        out += `<strong>${renderInline(text.slice(i + 2, end))}</strong>`
        i = end + 2
        continue
      }
    }

    const italicMark = text[i] === '*' || text[i] === '_' ? text[i] : ''
    if (italicMark && text[i + 1] !== italicMark) {
      const prev = text[i - 1]
      const next = text[i + 1]
      const underscoreOk = italicMark !== '_' || (!isWordChar(prev) && !isWordChar(next))
      if (underscoreOk && next && next !== ' ') {
        const end = findClosing(text, italicMark, i + 1)
        if (end > i + 1 && text[end - 1] !== ' ') {
          const after = text[end + 1]
          const closeOk = italicMark !== '_' || !isWordChar(after)
          if (closeOk) {
            out += `<em>${renderInline(text.slice(i + 1, end))}</em>`
            i = end + 1
            continue
          }
        }
      }
    }

    out += escapeHtml(text[i] ?? '')
    i += 1
  }
  return out
}

function splitTableRow(line: string) {
  let value = line.trim()
  if (value.startsWith('|')) value = value.slice(1)
  if (value.endsWith('|')) value = value.slice(0, -1)
  return value.split('|').map((cell) => cell.trim())
}

function isTableStart(lines: string[], index: number) {
  const header = lines[index] ?? ''
  const separator = lines[index + 1] ?? ''
  return header.includes('|') && TABLE_SEP.test(separator)
}

function isBlockStart(lines: string[], index: number) {
  const line = lines[index] ?? ''
  return (
    FENCE.test(line)
    || HEADING.test(line)
    || UL.test(line)
    || OL.test(line)
    || QUOTE.test(line)
    || HR.test(line)
    || isTableStart(lines, index)
  )
}

function renderTable(lines: string[], start: number) {
  const headers = splitTableRow(lines[start] ?? '')
  const aligns = splitTableRow(lines[start + 1] ?? '').map((cell) => {
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right) return 'center'
    if (right) return 'right'
    if (left) return 'left'
    return ''
  })
  let index = start + 2
  const rows: string[][] = []
  while (index < lines.length && (lines[index] ?? '').includes('|') && (lines[index] ?? '').trim()) {
    rows.push(splitTableRow(lines[index] ?? ''))
    index += 1
  }
  const alignAttr = (column: number) => (aligns[column] ? ` style="text-align:${aligns[column]}"` : '')
  const head = headers
    .map((cell, column) => `<th${alignAttr(column)}>${renderInline(cell)}</th>`)
    .join('')
  const body = rows
    .map((row) => `<tr>${headers.map((_, column) => `<td${alignAttr(column)}>${renderInline(row[column] ?? '')}</td>`).join('')}</tr>`)
    .join('')
  return {
    html: `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`,
    next: index,
  }
}

/** Convert manuscript Markdown into preview HTML. The source text is left unchanged. */
export function previewHtml(markdown: string) {
  if (!markdown.trim()) return ''
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const html: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    if (!line.trim()) {
      i += 1
      continue
    }

    const fence = line.match(FENCE)
    if (fence) {
      const lang = fence[1]
      const body: string[] = []
      i += 1
      while (i < lines.length && !/^```\s*$/.test(lines[i] ?? '')) {
        body.push(lines[i] ?? '')
        i += 1
      }
      if (i < lines.length) i += 1
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : ''
      html.push(`<pre><code${cls}>${escapeHtml(body.join('\n'))}</code></pre>`)
      continue
    }

    const heading = line.match(HEADING)
    if (heading) {
      const level = heading[1].length
      html.push(`<h${level}>${renderInline(heading[2] ?? '')}</h${level}>`)
      i += 1
      continue
    }

    if (HR.test(line)) {
      html.push('<hr />')
      i += 1
      continue
    }

    if (isTableStart(lines, i)) {
      const table = renderTable(lines, i)
      html.push(table.html)
      i = table.next
      continue
    }

    if (QUOTE.test(line)) {
      const quote: string[] = []
      while (i < lines.length && QUOTE.test(lines[i] ?? '')) {
        quote.push((lines[i] ?? '').replace(/^\s*>\s?/, ''))
        i += 1
      }
      html.push(`<blockquote>${previewHtml(quote.join('\n'))}</blockquote>`)
      continue
    }

    if (UL.test(line)) {
      const items: string[] = []
      while (i < lines.length && UL.test(lines[i] ?? '')) {
        items.push(`<li>${renderInline((lines[i] ?? '').replace(UL, ''))}</li>`)
        i += 1
      }
      html.push(`<ul>${items.join('')}</ul>`)
      continue
    }

    if (OL.test(line)) {
      const items: string[] = []
      while (i < lines.length && OL.test(lines[i] ?? '')) {
        items.push(`<li>${renderInline((lines[i] ?? '').replace(OL, ''))}</li>`)
        i += 1
      }
      html.push(`<ol>${items.join('')}</ol>`)
      continue
    }

    const paragraph: string[] = []
    while (i < lines.length && (lines[i] ?? '').trim() && !isBlockStart(lines, i)) {
      paragraph.push(lines[i] ?? '')
      i += 1
    }
    html.push(`<p>${paragraph.map((entry) => renderInline(entry)).join('<br />')}</p>`)
  }
  return html.join('')
}
