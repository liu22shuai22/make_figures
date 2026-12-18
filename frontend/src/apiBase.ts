/** API origin for desktop (Tauri injects window.__SEMANTIC_SAND_API__). Web keeps relative /api. */

declare global {
  interface Window {
    __SEMANTIC_SAND_API__?: string
  }
}

export function apiBase(): string {
  const raw = typeof window !== 'undefined' ? window.__SEMANTIC_SAND_API__ : undefined
  if (typeof raw !== 'string') return ''
  return raw.replace(/\/$/, '')
}

/** Prefix a root-relative API path when the desktop shell injects a base URL. */
export function apiUrl(path: string): string {
  const base = apiBase()
  if (!base) return path
  if (/^https?:\/\//i.test(path)) return path
  return `${base}${path.startsWith('/') ? path : `/${path}`}`
}
