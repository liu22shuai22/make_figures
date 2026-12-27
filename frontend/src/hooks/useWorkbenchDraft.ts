import { useCallback, useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import type { AppCopy } from '../appLocale'
import { assistantDraftUpload } from '../api'
import { toSequenceJson } from '../sequenceSpec'
import { toJsonSpec } from '../spec'
import { toUseCaseJson } from '../usecaseSpec'
import {
  clearWorkbenchDraft,
  isEmptyWorkbenchSnapshot,
  loadWorkbenchDraft,
  saveWorkbenchDraft,
  type WorkbenchDraftSnapshot,
} from '../workbenchDraft'
import type { Notice } from '../workbenchTypes'

interface UseWorkbenchDraftArgs {
  username: string | null
  token?: string
  /** When false (route keep-alive hidden), skip autosave churn; flush once on deactivate. */
  active?: boolean
  buildSnapshot: () => WorkbenchDraftSnapshot
  relayoutFromSnapshot: (snapshot: WorkbenchDraftSnapshot) => Promise<boolean>
  applyHydratedSnapshot: (snapshot: WorkbenchDraftSnapshot) => void
  resetBlankDraft: () => void
  copy: MutableRefObject<AppCopy>
  setNotice: (notice: Notice | null) => void
  erRenderedAt?: number
  ucRenderedAt?: number
  seqRenderedAt?: number
}

export function useWorkbenchDraft({
  username,
  token,
  active = true,
  buildSnapshot,
  relayoutFromSnapshot,
  applyHydratedSnapshot,
  resetBlankDraft,
  copy,
  setNotice,
  erRenderedAt,
  ucRenderedAt,
  seqRenderedAt,
}: UseWorkbenchDraftArgs) {
  const [draftHint, setDraftHint] = useState<string | null>(null)
  const [draftHydrated, setDraftHydrated] = useState(false)
  const draftSaveEnabled = useRef(false)
  const draftHydratedUser = useRef<string | null>(null)
  const pendingDraftRelayout = useRef(false)
  const wasActive = useRef(active)

  useEffect(() => {
    if (!username) {
      draftHydratedUser.current = null
      draftSaveEnabled.current = false
      pendingDraftRelayout.current = false
      setDraftHint(null)
      setDraftHydrated(true)
      return
    }
    if (draftHydratedUser.current === username) return
    setDraftHydrated(false)
    draftHydratedUser.current = username
    draftSaveEnabled.current = false
    pendingDraftRelayout.current = false
    const snapshot = loadWorkbenchDraft(username)
    if (!snapshot || isEmptyWorkbenchSnapshot(snapshot)) {
      // 换账号且无本地草稿时必须清空内存，否则会继承上一用户的图并自动存到新账号。
      resetBlankDraft()
      draftSaveEnabled.current = true
      setDraftHint(null)
      setDraftHydrated(true)
      return
    }
    applyHydratedSnapshot(snapshot)
    draftSaveEnabled.current = true
    setDraftHint(copy.current.draftRestored)
    setDraftHydrated(true)
    const hydratedUser = username
    void (async () => {
      const rendered = await relayoutFromSnapshot(snapshot)
      if (draftHydratedUser.current !== hydratedUser) return
      if (!rendered) pendingDraftRelayout.current = true
      setNotice({
        title: copy.current.draftRestored,
        items: [rendered ? copy.current.draftRestoredHint : copy.current.draftRestoredRelayout],
        action: rendered
          ? {
              label: copy.current.viewPreview,
              run: () => document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
            }
          : undefined,
      })
    })()
  }, [username, relayoutFromSnapshot, applyHydratedSnapshot, resetBlankDraft, copy, setNotice])

  useEffect(() => {
    if (!username || !token || !pendingDraftRelayout.current || !draftSaveEnabled.current) return
    pendingDraftRelayout.current = false
    const snapshot = buildSnapshot()
    if (isEmptyWorkbenchSnapshot(snapshot)) return
    const hydratedUser = username
    void (async () => {
      const rendered = await relayoutFromSnapshot(snapshot)
      if (!rendered || draftHydratedUser.current !== hydratedUser) return
      setNotice({
        title: copy.current.draftRestored,
        items: [copy.current.draftRestoredHint],
        action: {
          label: copy.current.viewPreview,
          run: () => document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
        },
      })
    })()
  }, [username, token, buildSnapshot, relayoutFromSnapshot, copy, setNotice])

  const persistDraft = useCallback(() => {
    if (!username || !draftSaveEnabled.current || draftHydratedUser.current !== username) return
    const snapshot = buildSnapshot()
    if (!saveWorkbenchDraft(username, snapshot)) {
      if (!isEmptyWorkbenchSnapshot(snapshot)) {
        setNotice({
          title: copy.current.draftSaveFailed,
          items: [],
        })
      }
      return
    }
    setDraftHint(isEmptyWorkbenchSnapshot(snapshot) ? null : copy.current.draftAutoSaved)
    if (token && !isEmptyWorkbenchSnapshot(snapshot)) {
      const kind = snapshot.diagramKind
      const spec = kind === 'usecase' ? toUseCaseJson(snapshot.usecase.spec)
        : kind === 'sequence' ? toSequenceJson(snapshot.sequence.spec)
          : toJsonSpec(snapshot.er.spec)
      void assistantDraftUpload(token, kind, spec).catch(() => undefined)
    }
  }, [username, token, buildSnapshot, copy, setNotice])

  const persistDraftRef = useRef(persistDraft)
  persistDraftRef.current = persistDraft
  const buildSnapshotRef = useRef(buildSnapshot)
  buildSnapshotRef.current = buildSnapshot

  useEffect(() => {
    if (!username || !draftSaveEnabled.current) return
    if (!active) {
      if (wasActive.current) persistDraftRef.current()
      wasActive.current = false
      return
    }
    wasActive.current = true
    const timer = window.setTimeout(() => persistDraftRef.current(), 400)
    return () => window.clearTimeout(timer)
  }, [username, buildSnapshot, active])

  // 仅在换账号或卸载时 flush；不要放进上面的 debounce effect，否则每次改稿都会立刻写盘
  useEffect(() => {
    if (!username) return
    const user = username
    return () => {
      if (draftHydratedUser.current !== user || !draftSaveEnabled.current) return
      void saveWorkbenchDraft(user, buildSnapshotRef.current())
    }
  }, [username])

  useEffect(() => {
    if (!active || !username || !draftSaveEnabled.current) return
    if (!erRenderedAt && !ucRenderedAt && !seqRenderedAt) return
    persistDraftRef.current()
  }, [erRenderedAt, ucRenderedAt, seqRenderedAt, username, active])

  const handleClearLocalDraft = useCallback(() => {
    if (!username) return
    if (!window.confirm(copy.current.clearLocalDraftConfirm)) return
    draftSaveEnabled.current = false
    clearWorkbenchDraft(username)
    resetBlankDraft()
    pendingDraftRelayout.current = false
    draftSaveEnabled.current = true
    setDraftHint(null)
    setNotice({ title: copy.current.draftCleared, items: [] })
  }, [username, copy, resetBlankDraft, setNotice])

  return { draftHint, draftHydrated, handleClearLocalDraft }
}
