import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocale } from '../LocaleContext'
import {
  assistantScheduleCreate,
  assistantScheduleDelete,
  assistantScheduleUpdate,
  assistantSchedules,
  type AssistantSchedule,
} from '../api'
import { channelHeaders } from '../channelSession'
import { apiUrl } from '../apiBase'

interface Skill {
  id: string
  name: string
  mode?: 'review' | 'agent'
  enabled?: boolean
  diagram_kind?: string | null
}

export default function AssistantSchedules({ token, kind }: { token?: string; kind?: string }) {
  const { app } = useLocale()
  const copy = app.assistant
  const [items, setItems] = useState<AssistantSchedule[]>([])
  const [skills, setSkills] = useState<Skill[]>([])
  const [skillId, setSkillId] = useState('')
  const [repeat, setRepeat] = useState<'daily' | 'weekly'>('weekly')
  const [hour, setHour] = useState(9)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const reviewSkills = useMemo(
    () => skills.filter((item) => item.enabled && item.mode === 'review' && (!kind || !item.diagram_kind || item.diagram_kind === kind)),
    [skills, kind],
  )

  const load = useCallback(async () => {
    if (!token) return
    setError('')
    try {
      const [list, skillRes] = await Promise.all([
        assistantSchedules(token),
        fetch(apiUrl('/api/assistant/skills'), {
          headers: { Authorization: `Bearer ${token}`, ...channelHeaders(token, true) },
          cache: 'no-store',
        }),
      ])
      setItems(list)
      if (skillRes.ok) {
        const body = await skillRes.json()
        const installed = Array.isArray(body.installed) ? body.installed : []
        setSkills(installed)
        if (!skillId && installed.length) {
          const first = installed.find((item: Skill) => item.enabled && item.mode === 'review')
          if (first) setSkillId(first.id)
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.scheduleFail)
    }
  }, [token, skillId, copy.scheduleFail])

  useEffect(() => {
    void load()
  }, [load])

  if (!token) return null

  const tzOffset = new Date().getTimezoneOffset()

  const onCreate = async () => {
    if (!token || !skillId || busy) return
    setBusy(true)
    setError('')
    try {
      const created = await assistantScheduleCreate(token, {
        skill_id: skillId,
        repeat,
        hour,
        minute: 0,
        tz_offset: tzOffset,
        enabled: true,
      })
      setItems((prev) => [...prev, created])
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.scheduleFail)
    } finally {
      setBusy(false)
    }
  }

  const onToggle = async (item: AssistantSchedule) => {
    if (!token || busy) return
    setBusy(true)
    setError('')
    try {
      const next = await assistantScheduleUpdate(token, item.id, { enabled: !item.enabled })
      setItems((prev) => prev.map((row) => (row.id === item.id ? next : row)))
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.scheduleFail)
    } finally {
      setBusy(false)
    }
  }

  const onDelete = async (id: string) => {
    if (!token || busy) return
    setBusy(true)
    setError('')
    try {
      await assistantScheduleDelete(token, id)
      setItems((prev) => prev.filter((row) => row.id !== id))
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.scheduleFail)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="ai-schedules" aria-label={copy.scheduleAria}>
      <p className="ai-skills-hint">{copy.scheduleHint}</p>
      {error ? <p className="ai-skills-error">{error}</p> : null}
      <div className="ai-schedules-form">
        <label>
          {copy.scheduleSkill}
          <select className="input" value={skillId} disabled={busy || !reviewSkills.length} onChange={(e) => setSkillId(e.target.value)}>
            {!reviewSkills.length ? <option value="">{copy.scheduleNoSkill}</option> : null}
            {reviewSkills.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
        </label>
        <label>
          {copy.scheduleRepeat}
          <select className="input" value={repeat} disabled={busy} onChange={(e) => setRepeat(e.target.value === 'daily' ? 'daily' : 'weekly')}>
            <option value="weekly">{copy.scheduleWeekly}</option>
            <option value="daily">{copy.scheduleDaily}</option>
          </select>
        </label>
        <label>
          {copy.scheduleHour}
          <select className="input" value={hour} disabled={busy} onChange={(e) => setHour(Number(e.target.value))}>
            {Array.from({ length: 24 }, (_, index) => (
              <option key={index} value={index}>{String(index).padStart(2, '0')}:00</option>
            ))}
          </select>
        </label>
        <button type="button" className="ai-skills-btn" disabled={busy || !skillId} onClick={() => void onCreate()}>
          {copy.scheduleAdd}
        </button>
      </div>
      {items.length ? (
        <ul className="ai-schedules-list">
          {items.map((item) => (
            <li key={item.id}>
              <div>
                <strong>{item.title}</strong>
                <span>{item.repeat === 'daily' ? copy.scheduleDaily : copy.scheduleWeekly} {String(item.hour).padStart(2, '0')}:00</span>
                <small>
                  {item.enabled
                    ? `${copy.scheduleNextLabel} ${new Date(item.next_run).toLocaleString()}`
                    : copy.schedulePaused}
                </small>
                {item.last_error ? <em>{item.last_error}</em> : null}
              </div>
              <div className="ai-skills-actions">
                <button type="button" className="ai-skills-btn" disabled={busy} onClick={() => void onToggle(item)}>
                  {item.enabled ? copy.scheduleDisable : copy.scheduleEnable}
                </button>
                <button type="button" className="ai-skills-btn is-danger" disabled={busy} onClick={() => void onDelete(item.id)}>
                  {copy.scheduleDelete}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ai-skills-empty">{copy.scheduleEmpty}</p>
      )}
    </section>
  )
}