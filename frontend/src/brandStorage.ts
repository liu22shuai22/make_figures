/**
 * Browser storage / event / protocol names under the Semantic Sand brand.
 */

export const AUTH_STORAGE_KEY = 'semantic-sand-auth'
export const AUTH_CHANGE_EVENT = 'semantic-sand-auth-change'
export const THEME_STORAGE_KEY = 'semantic-sand-theme'
export const LOCALE_STORAGE_KEY = 'semantic-sand-locale'
export const ASSIST_POS_STORAGE_KEY = 'semantic-sand-ai-assist-pos'
/** 欢迎页「如何发现我们」问卷；有记录则不再弹出 */
export const DISCOVERY_STORAGE_KEY = 'semantic-sand-discovery'
/** 匿名汇总用的浏览器级 ID（不含账号信息） */
export const DISCOVERY_CLIENT_STORAGE_KEY = 'semantic-sand-discovery-client'

const DISCOVERY_CLIENT_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/

export function readDiscoveryClientId(): string {
  try {
    const existing = window.localStorage.getItem(DISCOVERY_CLIENT_STORAGE_KEY)
    if (existing && DISCOVERY_CLIENT_PATTERN.test(existing)) return existing
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID().replace(/-/g, '')
        : `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
    window.localStorage.setItem(DISCOVERY_CLIENT_STORAGE_KEY, id)
    return id
  } catch {
    return `c${Date.now().toString(36)}`
  }
}
export const CHANNEL_PREFIX = 'semantic-sand-channels:'
export const RETENTION_PREFIX = 'semantic-sand-key-retention:'
export const WORKBENCH_DRAFT_PREFIX = 'semantic-sand-workbench-draft:'
export const FLOW_DRAFT_PREFIX = 'semantic-sand-flow-draft:'
export const PROVIDERS_HEADER = 'X-Semantic-Sand-Providers'
export const PROVIDERS_BUNDLE_FORMAT = 'semantic-sand-providers'

export function workbenchDraftKey(username: string) {
  return WORKBENCH_DRAFT_PREFIX + username
}

export function flowDraftKey(username: string) {
  return FLOW_DRAFT_PREFIX + username
}

export function channelKey(username: string) {
  return CHANNEL_PREFIX + username
}

export function retentionKey(username: string) {
  return RETENTION_PREFIX + username
}
