/**
 * Browser storage / event / protocol names under the Semantic Sand brand.
 */

export const AUTH_STORAGE_KEY = 'semantic-sand-auth'
export const AUTH_CHANGE_EVENT = 'semantic-sand-auth-change'
export const THEME_STORAGE_KEY = 'semantic-sand-theme'
export const LOCALE_STORAGE_KEY = 'semantic-sand-locale'
export const ASSIST_POS_STORAGE_KEY = 'semantic-sand-ai-assist-pos'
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
