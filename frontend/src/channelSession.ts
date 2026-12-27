/** 渠道配置存在本机浏览器：可选记 7 天 / 仅本次浏览 / 不保存。 */
import { loadSession } from './auth'
import {
  CHANNEL_PREFIX,
  PROVIDERS_HEADER,
  RETENTION_PREFIX,
  channelKey,
  retentionKey,
} from './brandStorage'

export interface BrowserProvider {
  id: string
  name?: string
  kind?: 'openai' | 'anthropic'
  base_url?: string
  model?: string
  preset?: string
  api_key?: string
  [key: string]: unknown
}

export interface BrowserStore {
  active_id: string | null
  providers: BrowserProvider[]
  roles?: Record<string, string>
}

/** 7 天本机记住 · 仅本次标签页 · 刷新即丢 */
export type KeyRetention = 'days7' | 'session' | 'none'

const DAYS7_MS = 7 * 24 * 60 * 60 * 1000

type Envelope = {
  v: 1
  expiresAt: number | null
  store: BrowserStore
}

const memoryByUser = new Map<string, BrowserStore>()

function emptyStore(): BrowserStore {
  return { active_id: null, providers: [], roles: {} }
}

function usernameFor(token: string): string {
  const session = loadSession()
  if (!session || session.token !== token) throw new Error('请先登录')
  return session.username
}

function parseStore(raw: unknown): BrowserStore | null {
  if (!raw || typeof raw !== 'object') return null
  const store = raw as BrowserStore
  if (!Array.isArray(store.providers) || store.providers.some((item) => !item || typeof item.id !== 'string')) {
    return null
  }
  return store
}

function writeRaw(storage: Storage, key: string, value: string) {
  storage.setItem(key, value)
}

function removeRaw(storage: Storage, key: string) {
  try {
    storage.removeItem(key)
  } catch {
    /* ignore quota / private mode */
  }
}

function readRaw(storage: Storage, key: string): string | null {
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

function decodePayload(raw: string): { store: BrowserStore; expiresAt: number | null } | null {
  try {
    const parsed = JSON.parse(raw) as Envelope | BrowserStore
    if (parsed && typeof parsed === 'object' && 'v' in parsed && (parsed as Envelope).v === 1) {
      const envelope = parsed as Envelope
      const store = parseStore(envelope.store)
      if (!store) return null
      return { store, expiresAt: typeof envelope.expiresAt === 'number' ? envelope.expiresAt : null }
    }
    const store = parseStore(parsed)
    if (!store) return null
    return { store, expiresAt: null }
  } catch {
    return null
  }
}

function encodePayload(store: BrowserStore, expiresAt: number | null): string {
  const envelope: Envelope = { v: 1, expiresAt, store }
  return JSON.stringify(envelope)
}

function assertSize(serialized: string) {
  if (4 * Math.ceil(new TextEncoder().encode(serialized).length / 3) > 32_000) {
    throw new Error('渠道配置过大，本次修改未保存，请减少导入的渠道或字段长度')
  }
}

function getKeyRetention(username: string): KeyRetention {
  try {
    const raw = window.localStorage.getItem(retentionKey(username))
    if (raw === 'days7' || raw === 'session' || raw === 'none') return raw
  } catch {
    /* ignore */
  }
  return 'days7'
}

export function getKeyRetentionForToken(token: string): KeyRetention {
  return getKeyRetention(usernameFor(token))
}

/** 切换记忆方式时尽量迁移当前渠道；不保存则只留在内存。 */
export function setKeyRetention(token: string, next: KeyRetention): KeyRetention {
  const username = usernameFor(token)
  const current = loadBrowserChannels(token)
  const prev = getKeyRetention(username)
  if (prev === next) return next

  if (next === 'none') {
    memoryByUser.set(username, current)
    try {
      window.localStorage.setItem(retentionKey(username), next)
    } catch {
      /* private mode：仍按内存策略工作 */
    }
    removeRaw(window.sessionStorage, channelKey(username))
    removeRaw(window.localStorage, channelKey(username))
    return next
  }

  const expiresAt = next === 'days7' ? Date.now() + DAYS7_MS : null
  const serialized = encodePayload(current, expiresAt)
  assertSize(serialized)
  // 先写入目标存储，成功后再删另一侧，避免写失败时密钥已被清掉
  if (next === 'days7') writeRaw(window.localStorage, channelKey(username), serialized)
  else writeRaw(window.sessionStorage, channelKey(username), serialized)
  try {
    window.localStorage.setItem(retentionKey(username), next)
  } catch {
    /* private mode：仍按内存策略工作 */
  }
  if (next === 'days7') removeRaw(window.sessionStorage, channelKey(username))
  else removeRaw(window.localStorage, channelKey(username))
  memoryByUser.delete(username)
  return next
}

function readBrowserChannels(username: string, retention: KeyRetention): BrowserStore {
  if (retention === 'none') {
    return memoryByUser.get(username) || emptyStore()
  }

  const primary = retention === 'days7' ? window.localStorage : window.sessionStorage
  const fallback = retention === 'days7' ? window.sessionStorage : window.localStorage
  const key = channelKey(username)

  const primaryRaw = readRaw(primary, key)
  if (primaryRaw) {
    const decoded = decodePayload(primaryRaw)
    if (!decoded) {
      removeRaw(primary, key)
      throw new Error('本地渠道配置无效，请重新导入')
    }
    if (retention === 'days7' && decoded.expiresAt != null && decoded.expiresAt <= Date.now()) {
      removeRaw(primary, key)
      removeRaw(fallback, key)
      return emptyStore()
    }
    return decoded.store
  }

  // 兼容旧版仅 sessionStorage：升到「记 7 天」时迁一次
  const fallbackRaw = readRaw(fallback, key)
  if (fallbackRaw) {
    const decoded = decodePayload(fallbackRaw)
    if (!decoded) {
      removeRaw(fallback, key)
      return emptyStore()
    }
    if (retention === 'days7') {
      const serialized = encodePayload(decoded.store, Date.now() + DAYS7_MS)
      try {
        writeRaw(window.localStorage, key, serialized)
        removeRaw(window.sessionStorage, key)
      } catch {
        /* keep reading from session for this turn */
      }
    }
    return decoded.store
  }

  return emptyStore()
}

/** 含明文 API Key 的本机渠道（按当前记忆策略读取）。 */
export function loadBrowserChannels(token: string): BrowserStore {
  const username = usernameFor(token)
  return readBrowserChannels(username, getKeyRetention(username))
}

export function channelHeaders(token?: string, all = false): Record<string, string> {
  if (!token) return {}
  const stored = loadBrowserChannels(token)
  const store = all
    ? stored
    : {
        active_id: stored.active_id,
        providers: stored.providers.filter((item) => item.id === stored.active_id),
        roles: stored.roles || {},
      }
  const bytes = new TextEncoder().encode(JSON.stringify(store))
  const encoded = btoa(Array.from(bytes, (value) => String.fromCharCode(value)).join(''))
  if (encoded.length > 32_000) throw new Error('渠道配置过大，请减少保存的渠道')
  return { [PROVIDERS_HEADER]: encoded }
}

export function saveBrowserChannels(token: string, payload: unknown) {
  if (!payload || typeof payload !== 'object' || !('browser_store' in payload)) return
  const store = (payload as { browser_store: BrowserStore }).browser_store
  if (!store || !Array.isArray(store.providers)) throw new Error('渠道返回格式无效')
  const username = usernameFor(token)
  const retention = getKeyRetention(username)
  const serialized = encodePayload(store, retention === 'days7' ? Date.now() + DAYS7_MS : null)
  assertSize(serialized)

  if (retention === 'none') {
    memoryByUser.set(username, store)
    removeRaw(window.sessionStorage, channelKey(username))
    removeRaw(window.localStorage, channelKey(username))
    return
  }
  if (retention === 'days7') writeRaw(window.localStorage, channelKey(username), serialized)
  else writeRaw(window.sessionStorage, channelKey(username), serialized)
  if (retention === 'days7') removeRaw(window.sessionStorage, channelKey(username))
  else removeRaw(window.localStorage, channelKey(username))
  memoryByUser.delete(username)
}

export function clearChannelsForUser(username: string) {
  removeRaw(window.sessionStorage, channelKey(username))
  removeRaw(window.localStorage, channelKey(username))
  removeRaw(window.localStorage, retentionKey(username))
  memoryByUser.delete(username)
}

export function clearAllChannelCaches() {
  memoryByUser.clear()
  const prefixes = [CHANNEL_PREFIX, RETENTION_PREFIX]
  for (const storage of [window.sessionStorage, window.localStorage]) {
    try {
      const keys: string[] = []
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i)
        if (key != null) keys.push(key)
      }
      for (const key of keys) {
        if (prefixes.some((prefix) => key.startsWith(prefix))) storage.removeItem(key)
      }
    } catch {
      /* ignore */
    }
  }
}
