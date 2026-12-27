import { useEffect, useRef, useState } from 'react'
import { apiUrl } from '../apiBase'
import { useLocale } from '../LocaleContext'

interface McpServer {
  id: string
  name: string
  transport: 'http' | 'stdio'
  enabled: boolean
  url?: string
  command?: string
  args?: string[]
  has_headers?: boolean
}

export default function AssistantMcp({ token }: { token: string }) {
  const { app } = useLocale()
  const copy = app.assistant
  const [admin, setAdmin] = useState(false)
  const [servers, setServers] = useState<McpServer[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [transport, setTransport] = useState<'http' | 'stdio'>('http')
  const [form, setForm] = useState({ id: '', name: '', url: '', command: '', args: '', header: '' })
  const identity = useRef(token)
  identity.current = token

  async function request(path = '', method = 'GET', body?: unknown) {
    const response = await fetch(apiUrl('/api/assistant/mcp' + path), {
      method,
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok) {
      if (response.status === 401) throw new Error(copy.skillsRelogin)
      let detail = ''
      try {
        const payload = await response.json()
        if (typeof payload?.detail === 'string') detail = payload.detail
      } catch {
        detail = ''
      }
      throw new Error(detail || copy.mcpClientFail)
    }
    return response.json()
  }

  async function refresh() {
    const data = await request()
    if (identity.current !== token) return
    setAdmin(Boolean(data.admin))
    setServers(Array.isArray(data.servers) ? data.servers : [])
  }

  useEffect(() => {
    setServers([])
    setError('')
    const controller = new AbortController()
    refresh().catch((caught) => {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : copy.mcpClientFail)
    })
    return () => controller.abort()
  }, [token])

  async function mutate(path: string, method: string, body?: unknown) {
    setBusy(true)
    setError('')
    try {
      const data = await request(path, method, body)
      if (data?.warning) setError(String(data.warning))
      await refresh()
      return true
    } catch (caught) {
      if (identity.current === token) {
        setError(caught instanceof Error ? caught.message : copy.mcpClientFail)
      }
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ai-mcp">
      <p className="ai-skills-hint">{copy.mcpClientHint}</p>
      {error ? <p className="ai-skills-error">{error}</p> : null}
      {servers.length === 0 ? <p className="ai-skills-empty">{copy.mcpClientEmpty}</p> : null}
      <ul className="ai-skills-list">
        {servers.map((server) => (
          <li key={server.id} className="ai-skills-card">
            <div className="ai-skills-card-top">
              <div className="ai-skills-card-title">
                <strong>{server.name}</strong>
                <span className="ai-skills-version">{server.id}</span>
              </div>
              <span className={'ai-skills-badge ' + (server.enabled ? 'is-ready' : 'is-disabled')}>
                {server.enabled ? copy.skillsStatusReady : copy.skillsStatusDisabled}
              </span>
            </div>
            <div className="ai-skills-meta">
              <span className="ai-skills-chip">{server.transport === 'http' ? 'HTTP' : copy.mcpClientStdio}</span>
              {admin && server.transport === 'http' && server.url ? (
                <span className="ai-skills-chip">{server.url}</span>
              ) : null}
              {admin && server.transport === 'stdio' && server.command ? (
                <span className="ai-skills-chip">{[server.command, ...(server.args || [])].join(' ')}</span>
              ) : null}
            </div>
            <div className="ai-skills-actions">
              <button
                type="button"
                className={'ai-skills-btn' + (server.enabled ? '' : ' is-primary')}
                disabled={busy}
                onClick={() => void mutate('/' + server.id, 'PUT', { enabled: !server.enabled })}
              >
                {server.enabled ? copy.skillsDisable : copy.skillsEnable}
              </button>
              {admin ? (
                <button
                  type="button"
                  className="ai-skills-btn is-danger"
                  disabled={busy}
                  onClick={() => void mutate('/' + server.id, 'DELETE')}
                >
                  {copy.mcpClientRemove}
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {admin ? (
        <form
          className="ai-mcp-form"
          onSubmit={(event) => {
            event.preventDefault()
            const body: Record<string, unknown> = {
              id: form.id.trim(),
              name: form.name.trim() || form.id.trim(),
              transport,
            }
            if (transport === 'http') {
              body.url = form.url.trim()
              if (form.header.trim()) body.headers = { Authorization: form.header.trim() }
            } else {
              body.command = form.command.trim()
              body.args = form.args.trim()
            }
            void mutate('', 'POST', body).then((ok) => {
              if (ok) setForm({ id: '', name: '', url: '', command: '', args: '', header: '' })
            })
          }}
        >
          <strong>{copy.mcpClientAdd}</strong>
          <div className="ai-mcp-grid">
            <input
              value={form.id}
              onChange={(event) => setForm({ ...form, id: event.target.value })}
              placeholder={copy.mcpClientId}
              disabled={busy}
              required
            />
            <input
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder={copy.mcpClientName}
              disabled={busy}
            />
            <select
              value={transport}
              onChange={(event) => setTransport(event.target.value as 'http' | 'stdio')}
              disabled={busy}
            >
              <option value="http">HTTP</option>
              <option value="stdio">{copy.mcpClientStdio}</option>
            </select>
            {transport === 'http' ? (
              <>
                <input
                  value={form.url}
                  onChange={(event) => setForm({ ...form, url: event.target.value })}
                  placeholder={copy.mcpClientUrl}
                  disabled={busy}
                  required
                />
                <input
                  value={form.header}
                  onChange={(event) => setForm({ ...form, header: event.target.value })}
                  placeholder={copy.mcpClientHeader}
                  disabled={busy}
                />
              </>
            ) : (
              <>
                <input
                  value={form.command}
                  onChange={(event) => setForm({ ...form, command: event.target.value })}
                  placeholder={copy.mcpClientCommand}
                  disabled={busy}
                  required
                />
                <input
                  value={form.args}
                  onChange={(event) => setForm({ ...form, args: event.target.value })}
                  placeholder={copy.mcpClientArgs}
                  disabled={busy}
                />
              </>
            )}
          </div>
          <button type="submit" className="ai-skills-btn is-primary" disabled={busy}>
            {copy.mcpClientSave}
          </button>
        </form>
      ) : (
        <p className="ai-skills-note">{copy.mcpClientNeedAdmin}</p>
      )}
    </div>
  )
}
