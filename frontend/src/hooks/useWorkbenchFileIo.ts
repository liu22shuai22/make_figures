import type { ChangeEvent, Dispatch, MutableRefObject, SetStateAction } from 'react'
import { ApiError, renderSpec, renderSequenceSpec, renderUseCaseSpec } from '../api'
import { kindSetter } from '../kindState'
import type { AppCopy } from '../appLocale'
import { isTauri } from '../desktopEnv'
import { downloadDataUrl, downloadDataUrls, downloadText, pickTextFile, safeFileName } from '../download'
import { attributePoints, parseSpec, positionsByName, toJsonSpec, validateSpec } from '../spec'
import { parseSequenceSpec, toSequenceJson, validateSequenceSpec } from '../sequenceSpec'
import {
  detectDiagramKind,
  parseUseCaseSpec,
  toUseCaseJson,
  validateUseCaseSpec,
} from '../usecaseSpec'
import type {
  CanvasRatio,
  DiagramKind,
  DiagramPositions,
  RelationPositions,
  RenderResult,
  RenderStyle,
  SequenceSpecDraft,
  SpecDraft,
  UseCaseSpecDraft,
} from '../types'
import { isEmptyErSpec, isEmptySeqSpec, isEmptyUcSpec } from '../workbenchDraft'
import type { DraftReview, Notice, WorkbenchError } from '../workbenchTypes'
import { loadKindDraft, scrollToPreview } from '../workbenchUi'

type SpecSetter<T> = Dispatch<SetStateAction<T>>
type PositionsSetter = Dispatch<SetStateAction<DiagramPositions | undefined>>

function importFollowUp(opts: {
  rendered: boolean
  canRender: boolean
  token?: string
  notices: string[]
  fixLeftFirst: string
  readyLoggedIn: string
  readyLogin: string
  viewPreview: string
  goLogin: string
  onLogin: () => void
}): Pick<Notice, 'items' | 'action'> {
  const { rendered, canRender, token, notices } = opts
  return {
    items: rendered
      ? notices
      : [
          !canRender ? opts.fixLeftFirst : token ? opts.readyLoggedIn : opts.readyLogin,
          ...notices,
        ],
    action: rendered
      ? { label: opts.viewPreview, run: scrollToPreview }
      : !token && canRender ? { label: opts.goLogin, run: opts.onLogin } : undefined,
  }
}

interface BusyRefs {
  generatingRef: MutableRefObject<boolean>
  submitting: MutableRefObject<boolean>
  pendingRender?: MutableRefObject<(() => void) | null>
}

interface RenderFns {
  renderDraft: (
    snapshot: SpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
    relationPositions?: RelationPositions,
    attributePositions?: [number, number][][],
  ) => Promise<boolean>
  renderUseCaseDraft: (
    snapshot: UseCaseSpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
    labelPositions?: RelationPositions,
  ) => Promise<boolean>
  renderSequenceDraft: (
    snapshot: SequenceSpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
  ) => Promise<boolean>
}

interface Args {
  diagramKind: DiagramKind
  isSequence: boolean
  isUseCase: boolean
  token?: string
  onLogin: () => void
  copy: MutableRefObject<AppCopy>
  busy: BusyRefs
  render: RenderFns
  spec: SpecDraft
  ucSpec: UseCaseSpecDraft
  seqSpec: SequenceSpecDraft
  setDiagramKind: SpecSetter<DiagramKind>
  setSpec: SpecSetter<SpecDraft>
  setUcSpec: SpecSetter<UseCaseSpecDraft>
  setSeqSpec: SpecSetter<SequenceSpecDraft>
  setSourceByKind: SpecSetter<Record<DiagramKind, string>>
  setUcReview: SpecSetter<DraftReview | null>
  setPositionsById: PositionsSetter
  setRelationPositionsById: PositionsSetter
  setAttributePositionsById: PositionsSetter
  setUcPositionsById: PositionsSetter
  setUcLabelPositionsById: PositionsSetter
  setSeqPositionsById: PositionsSetter
  setManualOpenByKind: SpecSetter<Record<DiagramKind, boolean>>
  setError: SpecSetter<WorkbenchError | null>
  setNotice: SpecSetter<Notice | null>
  setTab: SpecSetter<string>
  setLoading: SpecSetter<boolean>
  lastGeneratedSpec: MutableRefObject<SpecDraft | null>
  lastGeneratedUcSpec: MutableRefObject<UseCaseSpecDraft | null>
  lastGeneratedSeqSpec: MutableRefObject<SequenceSpecDraft | null>
  savedPositions?: DiagramPositions
  savedRelationPositions: RelationPositions
  attributePositionsById?: DiagramPositions
  savedUcPositions?: DiagramPositions
  savedUcLabelPositions: RelationPositions
  savedSeqPositions?: DiagramPositions
  activeSavedPositions: boolean
  activeResult: RenderResult | null
  stale: boolean
  tab: string
  ratio: CanvasRatio
  renderStyle: RenderStyle
}

/** JSON 导入 / 导出 / 预览下载与矢量导出 */
export function useWorkbenchFileIo(args: Args) {
  const {
    diagramKind,
    isSequence,
    isUseCase,
    token,
    onLogin,
    copy,
    busy,
    render,
    spec,
    ucSpec,
    seqSpec,
    setDiagramKind,
    setSpec,
    setUcSpec,
    setSeqSpec,
    setSourceByKind,
    setUcReview,
    setPositionsById,
    setRelationPositionsById,
    setAttributePositionsById,
    setUcPositionsById,
    setUcLabelPositionsById,
    setSeqPositionsById,
    setManualOpenByKind,
    setError,
    setNotice,
    setTab,
    setLoading,
    lastGeneratedSpec,
    lastGeneratedUcSpec,
    lastGeneratedSeqSpec,
    savedPositions,
    savedRelationPositions,
    attributePositionsById,
    savedUcPositions,
    savedUcLabelPositions,
    savedSeqPositions,
    activeSavedPositions,
    activeResult,
    stale,
    tab,
    ratio,
    renderStyle,
  } = args

  const setErSource = kindSetter(setSourceByKind, 'er')
  const setUcSource = kindSetter(setSourceByKind, 'usecase')
  const setSeqSource = kindSetter(setSourceByKind, 'sequence')
  const setUcManualOpen = kindSetter(setManualOpenByKind, 'usecase')
  const setSeqManualOpen = kindSetter(setManualOpenByKind, 'sequence')

  const importFile = async (file: File) => {
    if (busy.generatingRef.current || busy.submitting.current) return
    let text: string
    try {
      text = await file.text()
    } catch {
      setError({ title: copy.current.importFailed, detail: copy.current.importReadFail })
      return
    }
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch (caught) {
      setError({
        title: copy.current.importFailed,
        detail: copy.current.importBadJson(file.name, (caught as Error).message),
        keptPreview: true,
      })
      return
    }
    const importedKind = detectDiagramKind(raw) ?? diagramKind
    if (importedKind === 'usecase') {
      const parsed = parseUseCaseSpec(raw)
      if (!parsed.ok) {
        setError({
          title: copy.current.importFailed,
          detail: parsed.error || copy.current.importUcBad,
          keptPreview: true,
        })
        return
      }
      const nodes = [...parsed.spec.actors, ...parsed.spec.useCases]
      const positions = positionsByName(nodes, parsed.positionsById)
      const canRender = !validateUseCaseSpec(parsed.spec).some((issue) => issue.level === 'error')
      const labels = parsed.spec.dependencies.map(({ id }) => parsed.labelPositionsById?.[id] ?? null)
      await loadKindDraft({
        busy,
        empty: isEmptyUcSpec(ucSpec),
        confirm: () => {
          const summary = copy.current.summaryUc(ucSpec.actors.length, ucSpec.useCases.length)
          return window.confirm(copy.current.confirmImportUc(summary))
        },
        onCancel: () => setNotice({ title: copy.current.cancelledKeep, items: [] }),
        apply: () => {
          setDiagramKind('usecase')
          setUcSpec(parsed.spec)
          setUcSource('')
          setUcReview(null)
          setUcPositionsById(parsed.positionsById)
          setUcLabelPositionsById(parsed.labelPositionsById)
          setUcManualOpen(true)
          setError(null)
          setTab('overview')
          lastGeneratedUcSpec.current = parsed.spec
        },
        render: token && canRender
          ? () => render.renderUseCaseDraft(parsed.spec, positions, undefined, labels)
          : undefined,
        notice: (rendered) => ({
          title: copy.current.importedUc(
            file.name,
            rendered,
            parsed.spec.actors.length,
            parsed.spec.useCases.length,
          ),
          ...importFollowUp({
            rendered,
            canRender,
            token,
            notices: parsed.notices,
            fixLeftFirst: copy.current.fixLeftFirst,
            readyLoggedIn: copy.current.specReadyRelayout,
            readyLogin: copy.current.specReadyLogin,
            viewPreview: copy.current.viewPreview,
            goLogin: copy.current.goLogin,
            onLogin,
          }),
        }),
        setNotice,
      })
      return
    }

    if (importedKind === 'sequence') {
      const parsed = parseSequenceSpec(raw)
      if (!parsed.ok) {
        setError({
          title: copy.current.importFailed,
          detail: parsed.error || copy.current.importSeqBad,
          keptPreview: true,
        })
        return
      }
      const canRender = !validateSequenceSpec(parsed.spec).some((issue) => issue.level === 'error')
      const namedPositions = positionsByName(parsed.spec.participants, parsed.positionsById)
      await loadKindDraft({
        busy,
        empty: isEmptySeqSpec(seqSpec),
        confirm: () => {
          const summary = copy.current.summarySeq(seqSpec.participants.length, seqSpec.messages.length)
          return window.confirm(copy.current.confirmImportSeq(summary))
        },
        onCancel: () => setNotice({ title: copy.current.cancelledKeep, items: [] }),
        apply: () => {
          setDiagramKind('sequence')
          setSeqSpec(parsed.spec)
          setSeqSource('')
          setSeqPositionsById(parsed.positionsById)
          setSeqManualOpen(true)
          setError(null)
          setTab('overview')
          lastGeneratedSeqSpec.current = parsed.spec
        },
        render: token && canRender
          ? () => render.renderSequenceDraft(parsed.spec, namedPositions)
          : undefined,
        notice: (rendered) => ({
          title: copy.current.importedSeq(
            file.name,
            rendered,
            parsed.spec.participants.length,
            parsed.spec.messages.length,
          ),
          ...importFollowUp({
            rendered,
            canRender,
            token,
            notices: parsed.notices,
            fixLeftFirst: copy.current.fixLeftFirst,
            readyLoggedIn: copy.current.specReadyRelayout,
            readyLogin: copy.current.specReadyLogin,
            viewPreview: copy.current.viewPreview,
            goLogin: copy.current.goLogin,
            onLogin,
          }),
        }),
        setNotice,
      })
      return
    }

    const parsed = parseSpec(raw)
    if (!parsed.ok) {
      setError({
        title: copy.current.importFailed,
        detail: parsed.error.replace(/\s*当前编辑内容和预览都已保留。?\s*$/, '').trim() || copy.current.importErBad,
        keptPreview: true,
      })
      return
    }
    const namedPositions = positionsByName(parsed.spec.entities, parsed.positionsById)
    const relationPositions = parsed.spec.relations.map(({ id }) => parsed.relationPositionsById?.[id] ?? null)
    const canRender = !validateSpec(parsed.spec).some((issue) => issue.level === 'error')
    await loadKindDraft({
      busy,
      empty: isEmptyErSpec(spec),
      confirm: () => {
        const summary = copy.current.summaryEr(spec.entities.length, spec.relations.length)
        return window.confirm(copy.current.confirmImportEr(summary))
      },
      onCancel: () => setNotice({ title: copy.current.cancelledKeep, items: [] }),
      apply: () => {
        setDiagramKind('er')
        setSpec(parsed.spec)
        setErSource('')
        setPositionsById(parsed.positionsById)
        setRelationPositionsById(parsed.relationPositionsById)
        setAttributePositionsById(parsed.attributePositionsById)
        setError(null)
        setTab('overview')
        lastGeneratedSpec.current = parsed.spec
      },
      render: token && canRender
        ? () => render.renderDraft(
            parsed.spec,
            namedPositions,
            undefined,
            relationPositions,
            attributePoints(parsed.spec, parsed.attributePositionsById),
          )
        : undefined,
      notice: (rendered) => ({
        title: copy.current.imported(
          file.name,
          rendered,
          parsed.spec.entities.length,
          parsed.spec.relations.length,
        ),
        ...importFollowUp({
          rendered,
          canRender,
          token,
          notices: parsed.notices,
          fixLeftFirst: copy.current.fixLeftFirst,
          readyLoggedIn: copy.current.specReadyRender,
          readyLogin: copy.current.specReadyLogin,
          viewPreview: copy.current.viewPreview,
          goLogin: copy.current.goLogin,
          onLogin,
        }),
      }),
      setNotice,
    })
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // 清空 value，才能重复选择同一个文件
    event.target.value = ''
    if (file) void importFile(file)
  }

  const handleImportClick = async (fallback: () => void) => {
    if (!isTauri()) {
      fallback()
      return
    }
    const picked = await pickTextFile()
    if (!picked) return
    const file = new File([picked.text], picked.name, { type: 'application/json' })
    await importFile(file)
  }

  const handleExport = () => {
    void (async () => {
      if (isSequence) {
        const payload = toSequenceJson(seqSpec, savedSeqPositions)
        const name = `${safeFileName(seqSpec.title.trim() || 'sequence-spec')}.json`
        if (!(await downloadText(name, `${JSON.stringify(payload, null, 2)}\n`))) return
        setNotice({
          title: copy.current.exported(name),
          items: [savedSeqPositions ? copy.current.exportedWithLayout : copy.current.exportedSeq],
        })
        return
      }
      if (isUseCase) {
        const payload = toUseCaseJson(ucSpec, savedUcPositions, savedUcLabelPositions)
        const name = `${safeFileName(ucSpec.title.trim() || ucSpec.system.trim() || 'usecase-spec')}.json`
        if (!(await downloadText(name, `${JSON.stringify(payload, null, 2)}\n`))) return
        setNotice({
          title: copy.current.exported(name),
          items: [activeSavedPositions ? copy.current.exportedWithLayout : copy.current.exportedUc],
        })
        return
      }
      const payload = toJsonSpec(spec, savedPositions, savedRelationPositions, attributePoints(spec, attributePositionsById))
      const name = `${safeFileName(spec.title.trim() || 'er-spec')}.json`
      if (!(await downloadText(name, `${JSON.stringify(payload, null, 2)}\n`))) return
      setNotice({
        title: copy.current.exported(name),
        items: [savedPositions ? copy.current.exportedErPos : copy.current.exportedEr],
      })
    })()
  }

  const handleDownload = (url: string, filename: string) => {
    void downloadDataUrl(url, filename)
  }

  const handleDownloadAll = () => {
    if (!activeResult) return
    const images = [activeResult.overview, ...activeResult.entities]
    void downloadDataUrls(images.map((image) => ({ url: image.url, filename: image.filename })))
  }

  const handleVectorExport = async (exportFormat: 'pdf', all: boolean) => {
    if (!token || !activeResult || stale || busy.submitting.current || busy.generatingRef.current) return
    busy.submitting.current = true
    setLoading(true)
    setError(null)
    const selectedTab = tab
    try {
      const response = isSequence
        ? await renderSequenceSpec(toSequenceJson(seqSpec, savedSeqPositions), exportFormat, ratio, token, renderStyle)
        : isUseCase
          ? await renderUseCaseSpec(toUseCaseJson(ucSpec, savedUcPositions, savedUcLabelPositions),
            exportFormat, ratio, token, renderStyle)
          : await renderSpec(toJsonSpec(spec, savedPositions, savedRelationPositions, attributePoints(spec, attributePositionsById)), exportFormat, ratio, token, renderStyle)
      const images = all ? [response.overview, ...response.entities]
        : [response.entities.find(image => image.entity === selectedTab) ?? response.overview]
      await downloadDataUrls(images.map((image) => ({ url: image.url, filename: image.filename })))
    } catch (caught) {
      setError({
        title: copy.current.layoutFailed,
        detail: caught instanceof Error ? caught.message : copy.current.unknownError,
        action: caught instanceof ApiError && caught.status === 401 ? 'login' : undefined,
        keptPreview: true,
      })
    } finally {
      busy.submitting.current = false
      setLoading(false)
      const next = busy.pendingRender?.current
      if (busy.pendingRender) busy.pendingRender.current = null
      if (next) queueMicrotask(next)
    }
  }

  return {
    importFile,
    handleFileChange,
    handleImportClick,
    handleExport,
    handleDownload,
    handleDownloadAll,
    handleVectorExport,
  }
}
