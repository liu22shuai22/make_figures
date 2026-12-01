import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocale } from '../LocaleContext'

interface Skill {
  id: string
  name: string
  version: string
  description: string
  diagram_kind: string
  enabled?: boolean
}

type SkillRow = Skill & {
  installed: boolean
  enabled: boolean
  custom: boolean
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
    const response = await fetch('/api/assistant/skills' + path, {
      method,
      signal,
      cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok) {
      throw new Error(response.status === 401 ? copy.skillsRelogin : copy.skillsOpFailStatus(response.status))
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
        version: local?.version || item.version,
        description: local?.description || item.description,
        name: local?.name || item.name,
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
            accept=".json,application/json"
            disabled={busy}
            hidden
            onChange={async (event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (!file) return
              setFileLabel(file.name)
              if (file.size > 40000) {
                setError(copy.skillsTooLarge)
                return
              }
              try {
                await mutate('', 'POST', JSON.parse(await file.text()))
              } catch {
                setError(copy.skillsBadJson)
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

          return (
            <li key={skill.id} className={'ai-skills-card is-' + status}>
              <div className="ai-skills-card-top">
                <div className="ai-skills-card-title">
                  <strong>{skill.name}</strong>
                  {skill.version ? <span className="ai-skills-version">{skill.version}</span> : null}
                </div>
                <span className={'ai-skills-badge is-' + status}>{statusLabel}</span>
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
    </section>
  )
}
