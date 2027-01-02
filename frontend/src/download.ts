/** 下载相关的小工具：data URL / 文本 → 浏览器下载或桌面原生保存 */

import { isTauri } from './desktopEnv'

function triggerDownload(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.download = filename
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // 立刻 revoke 会让部分浏览器拿不到数据，延后释放
  window.setTimeout(() => URL.revokeObjectURL(href), 10_000)
}

function extensionOf(filename: string): string | undefined {
  const match = /\.([a-z0-9]+)$/i.exec(filename)
  return match?.[1]?.toLowerCase()
}

async function saveBytesNative(filename: string, bytes: Uint8Array, mime: string): Promise<boolean> {
  const { save } = await import('@tauri-apps/plugin-dialog')
  const { writeFile } = await import('@tauri-apps/plugin-fs')
  const ext = extensionOf(filename)
  const path = await save({
    defaultPath: filename,
    filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : undefined,
  })
  if (!path) return false
  await writeFile(path, bytes)
  void mime
  return true
}

/** 保存字节。桌面端用户取消对话框时返回 false。 */
export async function downloadBytes(filename: string, bytes: Uint8Array, mime: string): Promise<boolean> {
  if (isTauri()) return saveBytesNative(filename, bytes, mime)
  triggerDownload(new Blob([bytes as BlobPart], { type: mime }), filename)
  return true
}

export function dataUrlToBytes(url: string): { bytes: Uint8Array; mime: string } {
  const comma = url.indexOf(',')
  const header = comma >= 0 ? url.slice(0, comma) : ''
  const body = comma >= 0 ? url.slice(comma + 1) : url
  const mime = /data:([^;,]+)/.exec(header)?.[1] ?? 'application/octet-stream'
  const isBase64 = /;base64/i.test(header)

  let bytes: Uint8Array
  if (isBase64) {
    const binary = atob(body)
    bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  } else {
    bytes = new TextEncoder().encode(decodeURIComponent(body))
  }
  return { bytes, mime }
}

/** 把 base64 data URL 还原成二进制再下载，避免超长 data URL 直接给 <a download> 的限制 */
export async function downloadDataUrl(url: string, filename: string): Promise<boolean> {
  const { bytes, mime } = dataUrlToBytes(url)
  return downloadBytes(filename, bytes, mime)
}

export async function downloadText(
  filename: string,
  text: string,
  mime = 'application/json;charset=utf-8',
): Promise<boolean> {
  return downloadBytes(filename, new TextEncoder().encode(text), mime)
}

/** 桌面端逐个弹出保存框；浏览器仍错开触发，避免被拦截。用户取消后停止后续文件。 */
export async function downloadDataUrls(files: { url: string; filename: string }[]): Promise<void> {
  if (isTauri()) {
    for (const file of files) {
      const saved = await downloadDataUrl(file.url, file.filename)
      if (!saved) return
    }
    return
  }
  files.forEach((file, index) => {
    window.setTimeout(() => {
      void downloadDataUrl(file.url, file.filename)
    }, index * 400)
  })
}

/** 桌面端原生打开；浏览器返回 null，由调用方回退到 <input type="file">。 */
export async function pickTextFile(filters?: { name: string; extensions: string[] }[]): Promise<{
  name: string
  text: string
} | null> {
  if (!isTauri()) return null
  const { open } = await import('@tauri-apps/plugin-dialog')
  const { readTextFile } = await import('@tauri-apps/plugin-fs')
  const selected = await open({
    multiple: false,
    filters: filters ?? [{ name: 'JSON', extensions: ['json'] }],
  })
  if (!selected || Array.isArray(selected)) return null
  const text = await readTextFile(selected)
  const name = selected.replace(/^.*[\\/]/, '') || 'import.json'
  return { name, text }
}

/** 文件名里去掉 Windows/macOS 不接受的字符 */
export function safeFileName(input: string, fallback = 'er-spec'): string {
  const cleaned = input.replace(/[\\/:*?"<>|\r\n\t]+/g, '').trim()
  return cleaned || fallback
}
