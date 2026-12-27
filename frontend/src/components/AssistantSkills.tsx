import { useEffect, useMemo, useRef, useState } from 'react'
import { apiUrl } from '../apiBase'
import { SKILL_MD_BYTES_MAX, SKILL_ZIP_BYTES_MAX } from '../limits'
import { useLocale } from '../LocaleContext'
import AssistantMcp from './AssistantMcp'
import AssistantSchedules from './AssistantSchedules'

interface Skill {
  id: string
  name: string
  version: string
  description: string
  diagram_kind?: string | null
  enabled?: boolean
  mode?: 'review' | 'agent'
  has_scripts?: boolean
  permissions?: { exec?: boolean; network?: boolean }
}

type SkillRow = Skill & {
  installed: boolean
  enabled: boolean
  custom: boolean
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(reader.error || new Error('read failed'))
    reader.readAsDataURL(file)
  })
}

export default function AssistantSkills({
  token,
  kind,
  onRun,
}: {
  token?: string
  kind?: string
  onRun: (message: string) => void
}) {
  const { app } = useLocale()
  const copy = app.assistant
  const [installed, setInstalled] = useState<Skill[]>([])
  const [catalog, setCatalog] = useState<Skill[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [fileLabel, setFileLabel] = useState<string>(copy.skillsNoFile)
  const identity = useRef(token)
  identity.current = token

  async function request(path = '', method = 'GET', body?: unknown, signal?: AbortSignal) {
    const response = await fetch(apiUrl('/api/assistant/skills' + path), {
      method,
      signal,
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
        else if (Array.isArray(payload?.detail)) {
          detail = payload.detail
            .map((item: { msg?: string }) => item?.msg)
            .filter(Boolean)
            .join('; ')
        }
      } catch {
        detail = ''
      }
      if (!detail && response.status >= 500) {
        throw new Error(copy.skillsOpFailRetry)
      }
      throw new Error(detail || copy.skillsOpFailStatus(response.status))
    }
    return response.json()
  }

  async function refresh(signal?: AbortSignal) {
    const data = await request('', 'GET', undefined, signal)
    if (identity.current !== token) return
    setInstalled(data.installed)
    setCatalog(data.catalog)
  }

  useEffect(() => {
    setInstalled([])
    setCatalog([])
    setError('')
    setFileLabel(copy.skillsNoFile)
    if (!token) return
    const controller = new AbortController()
    refresh(controller.signal).catch((caught) => {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : copy.skillsOpFail)
    })
    return () => controller.abort()
  }, [token])

  async function mutate(path: string, method: string, body?: unknown) {
    setBusy(true)
    setError('')
    try {
      await request(path, method, body)
      await refresh()
    } catch (caught) {
      if (identity.current === token) {
        setError(caught instanceof Error ? caught.message : copy.skillsOpFail)
      }
    } finally {
      setBusy(false)
    }
  }

  const rows = useMemo<SkillRow[]>(() => {
    const byId = new Map<string, SkillRow>()
    for (const item of catalog) {
      const local = installed.find((skill) => skill.id === item.id)
      byId.set(item.id, {
        ...item,
        ...local,
        version: local?.version || item.version,
        description: local?.description || item.description,
        name: local?.name || item.name,
        mode: local?.mode || item.mode || 'review',
        has_scripts: local?.has_scripts ?? item.has_scripts,
        permissions: local?.permissions || item.permissions,
        installed: Boolean(local),
        enabled: local ? local.enabled !== false : false,
        custom: false,
      })
    }
    for (const item of installed) {
      if (byId.has(item.id)) continue
      byId.set(item.id, {
        ...item,
        installed: true,
        enabled: item.enabled !== false,
        custom: true,
        mode: item.mode || 'review',
      })
    }
    return [...byId.values()]
  }, [catalog, installed])

  if (!token) return <p className="ai-skills-empty">{copy.skillsNeedLogin}</p>

  return (
    <section className="ai-skills" aria-label={copy.tabSkills}>
      <p className="ai-skills-hint">{copy.skillsHint}</p>

      <div className="ai-skills-import">
        <div className="ai-skills-import-copy">
          <strong>{copy.skillsImport}</strong>
          <span>{fileLabel}</span>
        </div>
        <label className="ai-skills-import-btn">
          {copy.skillsPickFile}
          <input
            type="file"
            accept=".md,.markdown,.zip,text/markdown,application/zip"
            disabled={busy}
            hidden
            onChange={async (event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (!file) return
              setFileLabel(file.name)
              const lower = file.name.toLowerCase()
              const isZip = lower.endsWith('.zip')
              const isMd = lower.endsWith('.md') || lower.endsWith('.markdown')
              if (!isZip && !isMd) {
                setError(copy.skillsBadPackage)
                return
              }
              if (isMd && file.size > SKILL_MD_BYTES_MAX) {
                setError(copy.skillsTooLarge)
                return
              }
              if (isZip && file.size > SKILL_ZIP_BYTES_MAX) {
                setError(copy.skillsTooLarge)
                return
              }
              setBusy(true)
              setError('')
              try {
                if (isZip) {
                  await request('', 'POST', { zip_base64: await fileToBase64(file) })
                } else {
                  await request('', 'POST', { markdown: await file.text() })
                }
                await refresh()
              } catch (caught) {
                if (identity.current === token) {
                  const message = caught instanceof Error ? caught.message : copy.skillsBadPackage
                  setError(message || copy.skillsBadPackage)
                }
              } finally {
                setBusy(false)
              }
            }}
          />
        </label>
      </div>

      {error ? (
        <p className="ai-skills-error" role="alert">
          {error}
        </p>
      ) : null}

      {!rows.length ? <p className="ai-skills-empty">{copy.skillsEmpty}</p> : null}

      <ul className="ai-skills-list">
        {rows.map((skill) => {
          const isGeneral = !skill.diagram_kind
          const kindMismatch = Boolean(kind && skill.diagram_kind && kind !== skill.diagram_kind)
          const status = !skill.installed
            ? 'missing'
            : skill.enabled
              ? 'ready'
              : 'disabled'
          const statusLabel =
            status === 'ready'
              ? copy.skillsStatusReady
              : status === 'disabled'
                ? copy.skillsStatusDisabled
                : copy.skillsStatusMissing
          const mode = skill.mode === 'agent' || isGeneral ? 'agent' : 'review'

          return (
            <li key={skill.id} className={'ai-skills-card is-' + status}>
              <div className="ai-skills-card-top">
                <div className="ai-skills-card-title">
                  <strong>{skill.name}</strong>
                  {skill.version ? <span className="ai-skills-version">{skill.version}</span> : null}
                </div>
                <span className={'ai-skills-badge is-' + status}>{statusLabel}</span>
              </div>
              <div className="ai-skills-meta">
                <span className={'ai-skills-chip is-' + mode}>
                  {mode === 'agent' ? copy.skillsModeAgent : copy.skillsModeReview}
                </span>
                {isGeneral ? <span className="ai-skills-chip is-general">{copy.skillsModeGeneral}</span> : null}
                {skill.has_scripts ? <span className="ai-skills-chip">{copy.skillsBadgeScripts}</span> : null}
                {skill.permissions?.exec ? <span className="ai-skills-chip">{copy.skillsBadgeExec}</span> : null}
              </div>
              {skill.description ? <p className="ai-skills-desc">{skill.description}</p> : null}
              {skill.installed && skill.enabled && kindMismatch ? (
                <p className="ai-skills-note">{copy.skillsKindMismatch}</p>
              ) : null}
              <div className="ai-skills-actions">
                {!skill.installed ? (
                  <button
                    type="button"
                    className="ai-skills-btn is-primary"
                    disabled={busy}
                    onClick={() => {
                      const original = catalog.find(item => item.id === skill.id)
                      if (original) void mutate('', 'POST', original)
                    }}
                  >
                    {copy.skillsInstall}
                  </button>
                ) : skill.enabled ? (
                  <>
                    <button
                      type="button"
                      className="ai-skills-btn is-primary"
                      disabled={busy || kindMismatch}
                      onClick={() => onRun('/skill ' + skill.id)}
                    >
                      {copy.skillsUse}
                    </button>
                    <button
                      type="button"
                      className="ai-skills-btn"
                      disabled={busy}
                      onClick={() => void mutate('/' + skill.id, 'PUT', { enabled: false })}
                    >
                      {copy.skillsDisable}
                    </button>
                    <button
                      type="button"
                      className="ai-skills-btn is-danger"
                      disabled={busy}
                      onClick={() => void mutate('/' + skill.id, 'DELETE')}
                    >
                      {copy.skillsUninstall}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="ai-skills-btn is-primary"
                      disabled={busy}
                      onClick={() => void mutate('/' + skill.id, 'PUT', { enabled: true })}
                    >
                      {copy.skillsEnable}
                    </button>
                    <button
                      type="button"
                      className="ai-skills-btn is-danger"
                      disabled={busy}
                      onClick={() => void mutate('/' + skill.id, 'DELETE')}
                    >
                      {copy.skillsUninstall}
                    </button>
                  </>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {token ? <AssistantSchedules token={token} kind={kind} /> : null}
      {token ? <AssistantMcp token={token} /> : null}
    </section>
  )
}
