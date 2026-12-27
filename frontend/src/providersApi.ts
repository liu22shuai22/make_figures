import { apiUrl } from './apiBase'
import { PROVIDERS_BUNDLE_FORMAT } from './brandStorage'
import { channelHeaders, loadBrowserChannels, saveBrowserChannels } from './channelSession'
import { invalidateSession } from './auth'
/** API 平台：New API 风格多模型渠道接入 */

export interface ProviderPreset {
  id: string
  name: string
  kind: 'openai' | 'anthropic'
  base_url: string
  model: string
  hint: string
  /** 控制台 / 密钥页，用于「获取密钥」跳转 */
  site?: string
  default_key: string
}

export interface ProviderCapabilities {
  supports_tools: boolean
  supports_thinking: boolean
  thinking_params: string[]
  context_window: number
}

export interface ProviderPublic {
  id: string
  name: string
  kind: 'openai' | 'anthropic'
  base_url: string
  api_key_masked: string
  has_key: boolean
  model: string
  preset: string
  ready: boolean
  capabilities?: ProviderCapabilities
}

export interface ProvidersPayload {
  active_id: string | null
  roles?: Record<string, string>
  providers: ProviderPublic[]
  presets: ProviderPreset[]
}

export interface ModelOption {
  id: string
  display_name: string
  owned_by?: string
}

async function readJson(response: Response) {
  const text = await response.text()
  try {
    return text ? JSON.parse(text) : null
  } catch {
    return null
  }
}

function detailMessage(data: unknown, fallback: string) {
  if (data && typeof data === 'object' && 'detail' in data) {
    const detail = (data as { detail: unknown }).detail
    if (typeof detail === 'string' && detail.trim()) return detail
  }
  return fallback
}

const channelRequests = new Map<string, Promise<unknown>>()

function authFetch(path: string, token: string, init?: RequestInit) {
  // Each operation reads the configuration committed by the preceding operation.
  const previous = channelRequests.get(token) || Promise.resolve()
  const task = previous.catch(() => undefined).then(() => sendChannelRequest(path, token, init))
  channelRequests.set(token, task)
  const cleanup = () => { if (channelRequests.get(token) === task) channelRequests.delete(token) }
  void task.then(cleanup, cleanup)
  return task
}

async function sendChannelRequest(path: string, token: string, init?: RequestInit) {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 30_000)
  try {
    const response = await fetch(apiUrl(path), {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...channelHeaders(token, true),
        Authorization: `Bearer ${token}`,
        ...(init?.headers || {}),
      },
    })
    const data = await readJson(response)
    if (response.status === 401) invalidateSession(token)
    if (response.ok) saveBrowserChannels(token, data)
    return { response, data }
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw new Error('渠道请求超时，请重试')
    throw error
  } finally {
    window.clearTimeout(timer)
  }
}

export async function fetchProviders(token: string): Promise<ProvidersPayload> {
  const { response, data } = await authFetch('/api/providers', token, { method: 'GET' })
  if (!response.ok) throw new Error(detailMessage(data, '无法读取渠道列表'))
  return data as ProvidersPayload
}

export type ProviderBundle = {
  format: string
  version: number
  exported_at?: string
  include_secrets?: boolean
  active_id?: string | null
  roles?: Record<string, string>
  providers: Array<{
    id?: string
    name: string
    kind: 'openai' | 'anthropic'
    base_url: string
    model: string
    preset: string
    api_key?: string
    has_key?: boolean
  }>
}

/**
 * Export from the browser-local store. Keys follow the retention setting; building the
 * file here avoids WAF/proxy stripping of `secrets` query params and server echo gaps.
 */
export function exportProviders(token: string, includeSecrets = false): ProviderBundle {
  const store = loadBrowserChannels(token)
  return {
    format: PROVIDERS_BUNDLE_FORMAT,
    version: 1,
    exported_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    include_secrets: includeSecrets,
    active_id: store.active_id,
    roles: store.roles || {},
    providers: store.providers.map((item) => {
      const row: ProviderBundle['providers'][number] = {
        id: item.id,
        name: typeof item.name === 'string' ? item.name : '未命名渠道',
        kind: item.kind === 'anthropic' ? 'anthropic' : 'openai',
        base_url: typeof item.base_url === 'string' ? item.base_url : '',
        model: typeof item.model === 'string' ? item.model : '',
        preset: typeof item.preset === 'string' ? item.preset : 'custom',
      }
      const key = typeof item.api_key === 'string' ? item.api_key : ''
      if (includeSecrets) row.api_key = key
      else row.has_key = Boolean(key.trim())
      return row
    }),
  }
}

export async function importProviders(
  token: string,
  bundle: ProviderBundle | Record<string, unknown>,
  mode: 'merge' | 'replace' = 'merge',
): Promise<ProvidersPayload> {
  const { response, data } = await authFetch('/api/providers/import', token, {
    method: 'POST',
    body: JSON.stringify({ bundle, mode }),
  })
  if (!response.ok) throw new Error(detailMessage(data, '导入渠道失败'))
  return data as ProvidersPayload
}

export async function saveProvider(
  token: string,
  body: {
    id?: string
    name: string
    kind: 'openai' | 'anthropic'
    base_url: string
    api_key: string
    model: string
    preset: string
    activate?: boolean
  },
): Promise<ProvidersPayload> {
  const { response, data } = await authFetch('/api/providers', token, {
    method: 'POST',
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(detailMessage(data, '保存渠道失败'))
  return data as ProvidersPayload
}

export async function setProviderRoles(token: string, roles: Record<string, string>): Promise<ProvidersPayload> {
  const { response, data } = await authFetch('/api/providers/roles', token, {
    method: 'PUT',
    body: JSON.stringify({ roles }),
  })
  if (!response.ok) throw new Error(detailMessage(data, '保存角色渠道失败'))
  return data as ProvidersPayload
}

export async function activateProvider(token: string, id: string): Promise<ProvidersPayload> {
  const { response, data } = await authFetch('/api/providers/active', token, {
    method: 'PUT',
    body: JSON.stringify({ id }),
  })
  if (!response.ok) throw new Error(detailMessage(data, '切换渠道失败'))
  return data as ProvidersPayload
}

export async function removeProvider(token: string, id: string): Promise<ProvidersPayload> {
  const { response, data } = await authFetch(`/api/providers/${encodeURIComponent(id)}`, token, {
    method: 'DELETE',
  })
  if (!response.ok) throw new Error(detailMessage(data, '删除渠道失败'))
  return data as ProvidersPayload
}

export async function probeGateway(
  token: string,
  body: { base_url: string; api_key?: string; id?: string },
): Promise<{ ok: boolean; models: ModelOption[]; error: string | null; base_url: string; hello: unknown }> {
  const { response, data } = await authFetch('/api/providers/probe-gateway', token, {
    method: 'POST',
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(detailMessage(data, '探测网关失败'))
  return data as { ok: boolean; models: ModelOption[]; error: string | null; base_url: string; hello: unknown }
}

export async function listRemoteModels(
  token: string,
  body: { base_url: string; api_key: string; id?: string },
): Promise<ModelOption[]> {
  const { response, data } = await authFetch('/api/providers/list-models', token, {
    method: 'POST',
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(detailMessage(data, '拉取模型列表失败'))
  const models = (data as { models?: ModelOption[] })?.models
  return Array.isArray(models) ? models : []
}
