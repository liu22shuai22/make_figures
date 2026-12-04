import { useCallback, useRef } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { EditDraft } from '../assistantEdits'
import {
  ApiError,
  generateSpec,
  generateSequenceSpec,
  generateUseCaseSpec,
} from '../api'
import type { AppCopy } from '../appLocale'
import { DESCRIBE_LIMIT } from '../components/DescribeBox'
import type { UseCaseReviewOutcome } from '../components/UseCaseReviewPanel'
import type { Acceptance } from '../generationFeedback'
import { parseSpec } from '../spec'
import { parseSequenceSpec } from '../sequenceSpec'
import { parseUseCaseSpec } from '../usecaseSpec'
import type {
  CanvasRatio,
  DiagramKind,
  DiagramPositions,
  ImageFormat,
  RelationPositions,
  RenderResult,
  RenderStyle,
  SequenceSpecDraft,
  SpecDraft,
  UseCaseSpecDraft,
} from '../types'
import type { WorkbenchDraftSnapshot } from '../workbenchDraft'
import {
  readSample,
  readSequenceSample,
  readUseCaseSample,
  requestUseCaseReview,
  type DraftReview,
  type Notice,
  type WorkbenchError,
} from '../workbenchTypes'
import { scrollToPreview } from '../workbenchUi'

type Setter<T> = Dispatch<SetStateAction<T>>
type PositionsSetter = Dispatch<SetStateAction<DiagramPositions | undefined>>

type RenderOptions = Pick<WorkbenchDraftSnapshot, 'format' | 'ratio' | 'renderStyle'> & {
  signal?: AbortSignal
}

interface BusyRefs {
  generatingRef: MutableRefObject<boolean>
  submitting: MutableRefObject<boolean>
}

interface RenderFns {
  renderDraft: (
    snapshot: SpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
    relationPositions?: RelationPositions,
    attributePositions?: [number, number][][],
    options?: RenderOptions,
  ) => Promise<boolean>
  renderUseCaseDraft: (
    snapshot: UseCaseSpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
    labelPositions?: RelationPositions,
    options?: RenderOptions,
  ) => Promise<boolean>
  renderSequenceDraft: (
    snapshot: SequenceSpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
    options?: RenderOptions,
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
  descriptionVersion: MutableRefObject<number>
  render: RenderFns
  format: ImageFormat
  ratio: CanvasRatio
  renderStyle: RenderStyle
  describe: string
  ucDescribe: string
  seqDescribe: string
  setDescribe: Setter<string>
  setUcDescribe: Setter<string>
  setSeqDescribe: Setter<string>
  setDescribeError: Setter<string | null>
  setUcDescribeError: Setter<string | null>
  setSeqDescribeError: Setter<string | null>
  spec: SpecDraft
  ucSpec: UseCaseSpecDraft
  seqSpec: SequenceSpecDraft
  setSpec: Setter<SpecDraft>
  setUcSpec: Setter<UseCaseSpecDraft>
  setSeqSpec: Setter<SequenceSpecDraft>
  setErSource: Setter<string>
  setUcSource: Setter<string>
  setSeqSource: Setter<string>
  currentSpec: MutableRefObject<SpecDraft>
  currentUcSpec: MutableRefObject<UseCaseSpecDraft>
  currentSeqSpec: MutableRefObject<SequenceSpecDraft>
  lastGeneratedSpec: MutableRefObject<SpecDraft | null>
  lastGeneratedUcSpec: MutableRefObject<UseCaseSpecDraft | null>
  lastGeneratedSeqSpec: MutableRefObject<SequenceSpecDraft | null>
  emptyDraft: boolean
  emptyErDraft: boolean
  emptyUcDraft: boolean
  emptySeqDraft: boolean
  savedPositions?: DiagramPositions
  setDiagramKind: Setter<DiagramKind>
  setPositionsById: PositionsSetter
  setRelationPositionsById: PositionsSetter
  setAttributePositionsById: PositionsSetter
  setUcPositionsById: PositionsSetter
  setUcLabelPositionsById: PositionsSetter
  setSeqPositionsById: PositionsSetter
  setUcManualOpen: Setter<boolean>
  setSeqManualOpen: Setter<boolean>
  setResult: Setter<RenderResult | null>
  setUcResult: Setter<RenderResult | null>
  setSeqResult: Setter<RenderResult | null>
  setUcReview: Setter<DraftReview | null>
  setGenerating: Setter<boolean>
  setError: Setter<WorkbenchError | null>
  setNotice: Setter<Notice | null>
  setTab: Setter<string>
  retainAcceptance: (kind: DiagramKind, acceptance: Acceptance | undefined, source: EditDraft, text: string) => void
  attachUseCaseReview: (
    text: string,
    draft: UseCaseSpecDraft,
    result: Promise<UseCaseReviewOutcome>,
  ) => void
}

/** 自然语言生成与样例载入 */
export function useWorkbenchGenerate(args: Args) {
  const {
    diagramKind,
    isSequence,
    isUseCase,
    token,
    onLogin,
    copy,
    busy,
    descriptionVersion,
    render,
    format,
    ratio,
    renderStyle,
    describe,
    ucDescribe,
    seqDescribe,
    setDescribe,
    setUcDescribe,
    setSeqDescribe,
    setDescribeError,
    setUcDescribeError,
    setSeqDescribeError,
    spec,
    ucSpec,
    seqSpec,
    setSpec,
    setUcSpec,
    setSeqSpec,
    setErSource,
    setUcSource,
    setSeqSource,
    currentSpec,
    currentUcSpec,
    currentSeqSpec,
    lastGeneratedSpec,
    lastGeneratedUcSpec,
    lastGeneratedSeqSpec,
    emptyDraft,
    emptyErDraft,
    emptyUcDraft,
    emptySeqDraft,
    savedPositions,
    setDiagramKind,
    setPositionsById,
    setRelationPositionsById,
    setAttributePositionsById,
    setUcPositionsById,
    setUcLabelPositionsById,
    setSeqPositionsById,
    setUcManualOpen,
    setSeqManualOpen,
    setResult,
    setUcResult,
    setSeqResult,
    setUcReview,
    setGenerating,
    setError,
    setNotice,
    setTab,
    retainAcceptance,
    attachUseCaseReview,
  } = args

  const { renderDraft, renderUseCaseDraft, renderSequenceDraft } = render
  const generationController = useRef<AbortController | null>(null)

  const handleGenerate = useCallback(async () => {
    if (busy.generatingRef.current || busy.submitting.current) return

    if (diagramKind === 'usecase') {
      if (!token) {
        setUcDescribeError(null)
        setError({ title: copy.current.needLogin, detail: copy.current.needLoginUcGen, action: 'login' })
        return
      }
      const text = ucDescribe.trim()
      const submittedVersion = descriptionVersion.current
      const length = Array.from(text).length
      if (length === 0) {
        setUcDescribeError(copy.current.describeEmptyUc)
        return
      }
      if (length > DESCRIBE_LIMIT) {
        setUcDescribeError(copy.current.describeOver(DESCRIBE_LIMIT, length))
        return
      }
      if (!emptyUcDraft && ucSpec !== lastGeneratedUcSpec.current) {
        const summary = copy.current.summaryUc(ucSpec.actors.length, ucSpec.useCases.length)
        const confirmed = window.confirm(copy.current.confirmReplaceUc(summary))
        if (!confirmed) {
          setNotice({ title: copy.current.cancelledKeep, items: [] })
          return
        }
      }

      const controller = new AbortController()
      generationController.current = controller
      busy.generatingRef.current = true
      setGenerating(true)
      setUcDescribeError(null)
      setError(null)
      setNotice(null)
      try {
        const { spec: rawSpec, reviewNotes, acceptance } = await generateUseCaseSpec(text, token, controller.signal)
        controller.signal.throwIfAborted()
        const parsed = parseUseCaseSpec(rawSpec)
        if (!parsed.ok) {
          setError({
            title: copy.current.modelSpecBad,
            detail: parsed.error || copy.current.adjustRetry,
            action: 'channel',
            keptPreview: true,
          })
          return
        }
        const review = requestUseCaseReview(text, parsed.spec, token, copy.current.reviewUnavailable)
        let cancelled = false
        const adoptSpec = () => {
          setUcSpec(parsed.spec)
          setUcSource(text)
          retainAcceptance('usecase', acceptance, parsed.spec, text)
          attachUseCaseReview(text, parsed.spec, review)
          lastGeneratedUcSpec.current = parsed.spec
          setUcPositionsById(undefined)
          setUcLabelPositionsById(undefined)
          setUcManualOpen(true)
          setTab('overview')
        }
        if (acceptance?.status === 'rejected_structure') {
          setError({ title: copy.current.modelSpecBad, detail: acceptance.findings.map((f) => f.message).join('；'), keptPreview: true })
        }
        const rendered = acceptance?.status === 'rejected_structure' ? false : await renderUseCaseDraft(parsed.spec, undefined, () => {
          controller.signal.throwIfAborted()
          if (
            currentUcSpec.current !== ucSpec &&
            !window.confirm(copy.current.confirmReplaceWhileWaiting)
          ) {
            cancelled = true
            return false
          }
          adoptSpec()
          return true
        }, undefined, { format, ratio, renderStyle, signal: controller.signal })
        controller.signal.throwIfAborted()
        if (cancelled) {
          setNotice({ title: copy.current.cancelledKeepDraft, items: [] })
          return
        }
        const needsRestore = !rendered && (!emptyUcDraft || currentUcSpec.current !== ucSpec)
        if (!rendered && !needsRestore) adoptSpec()
        if (rendered && descriptionVersion.current === submittedVersion) setUcDescribe('')
        setNotice({
          title: copy.current.genUcDone(rendered, parsed.spec.actors.length, parsed.spec.useCases.length),
          items: [
            rendered
              ? copy.current.nextScene
              : needsRestore
                ? copy.current.newSpecNotRendered
                : copy.current.specInForm,
            ...reviewNotes.map((note) => copy.current.pendingConfirm(note)),
            ...parsed.notices,
          ],
          action: rendered
            ? {
                label: copy.current.viewResult,
                run: scrollToPreview,
              }
            : needsRestore ? {
                label: copy.current.loadGenerated,
                run: () => {
                  if (busy.submitting.current || busy.generatingRef.current || !window.confirm(copy.current.confirmLoadGenerated)) return
                  adoptSpec()
                  setNotice({ title: copy.current.loadedUcSpec, items: [...reviewNotes.map((note) => copy.current.pendingConfirm(note)), ...parsed.notices] })
                },
              } : undefined,
        })
      } catch (caught) {
        if (controller.signal.aborted) {
          setNotice({ title: copy.current.generationStopped, items: [copy.current.generationStopHint] })
          return
        }
        const detail = caught instanceof ApiError ? caught.message : ((caught as Error)?.message ?? copy.current.unknownError)
        const needLogin = caught instanceof ApiError && caught.status === 401
        setError({
          title: needLogin ? copy.current.needLogin : copy.current.genFailed,
          detail,
          action: needLogin ? 'login' : 'channel',
          keptPreview: true,
        })
      } finally {
        generationController.current = null
        busy.generatingRef.current = false
        setGenerating(false)
      }
      return
    }

    if (diagramKind === 'sequence') {
      if (!token) {
        setSeqDescribeError(null)
        setError({ title: copy.current.needLogin, detail: copy.current.needLoginSeqGen, action: 'login' })
        return
      }
      const text = seqDescribe.trim()
      const submittedVersion = descriptionVersion.current
      const length = Array.from(text).length
      if (length === 0) {
        setSeqDescribeError(copy.current.describeEmptySeq)
        return
      }
      if (length > DESCRIBE_LIMIT) {
        setSeqDescribeError(copy.current.describeOver(DESCRIBE_LIMIT, length))
        return
      }
      if (!emptySeqDraft && seqSpec !== lastGeneratedSeqSpec.current) {
        const summary = copy.current.summarySeq(seqSpec.participants.length, seqSpec.messages.length)
        const confirmed = window.confirm(copy.current.confirmReplaceSeq(summary))
        if (!confirmed) {
          setNotice({ title: copy.current.cancelledKeep, items: [] })
          return
        }
      }

      const controller = new AbortController()
      generationController.current = controller
      busy.generatingRef.current = true
      setGenerating(true)
      setSeqDescribeError(null)
      setError(null)
      setNotice(null)
      try {
        const { spec: rawSpec, acceptance } = await generateSequenceSpec(text, token, controller.signal)
        controller.signal.throwIfAborted()
        const parsed = parseSequenceSpec(rawSpec)
        if (!parsed.ok) {
          setError({
            title: copy.current.modelSpecBad,
            detail: parsed.error || copy.current.adjustRetry,
            action: 'channel',
            keptPreview: true,
          })
          return
        }
        let cancelled = false
        const adoptSpec = () => {
          setSeqSpec(parsed.spec)
          setSeqSource(text)
          lastGeneratedSeqSpec.current = parsed.spec
          setSeqManualOpen(true)
          setTab('overview')
        }
        if (acceptance?.status === 'rejected_structure') {
          setError({ title: copy.current.modelSpecBad, detail: acceptance.findings.map((f) => f.message).join('；'), keptPreview: true })
        }
        const rendered = acceptance?.status === 'rejected_structure' ? false : await renderSequenceDraft(parsed.spec, undefined, () => {
          controller.signal.throwIfAborted()
          if (
            currentSeqSpec.current !== seqSpec &&
            !window.confirm(copy.current.confirmReplaceWhileWaiting)
          ) {
            cancelled = true
            return false
          }
          setSeqPositionsById(undefined)
          adoptSpec()
          return true
        }, { format, ratio, renderStyle, signal: controller.signal })
        controller.signal.throwIfAborted()
        if (cancelled) {
          setNotice({ title: copy.current.cancelledKeepDraft, items: [] })
          return
        }
        const needsRestore = !rendered && (!emptySeqDraft || currentSeqSpec.current !== seqSpec)
        if (!rendered && !needsRestore) adoptSpec()
        if (rendered && descriptionVersion.current === submittedVersion) setSeqDescribe('')
        setNotice({
          title: copy.current.genSeqDone(rendered, parsed.spec.participants.length, parsed.spec.messages.length),
          items: [
            rendered
              ? copy.current.nextSeq
              : needsRestore
                ? copy.current.newSpecNotRendered
                : copy.current.specInForm,
            ...parsed.notices,
          ],
          action: rendered
            ? {
                label: copy.current.viewResult,
                run: scrollToPreview,
              }
            : needsRestore ? {
                label: copy.current.loadGenerated,
                run: () => {
                  if (busy.submitting.current || busy.generatingRef.current || !window.confirm(copy.current.confirmLoadGenerated)) return
                  adoptSpec()
                  setNotice({ title: copy.current.loadedSeqSpec, items: [...parsed.notices] })
                },
              } : undefined,
        })
      } catch (caught) {
        if (controller.signal.aborted) {
          setNotice({ title: copy.current.generationStopped, items: [copy.current.generationStopHint] })
          return
        }
        const detail = caught instanceof ApiError ? caught.message : ((caught as Error)?.message ?? copy.current.unknownError)
        const needLogin = caught instanceof ApiError && caught.status === 401
        setError({
          title: needLogin ? copy.current.needLogin : copy.current.genFailed,
          detail,
          action: needLogin ? 'login' : 'channel',
          keptPreview: true,
        })
      } finally {
        generationController.current = null
        busy.generatingRef.current = false
        setGenerating(false)
      }
      return
    }

    if (!token) {
      setDescribeError(null)
      setError({ title: copy.current.needLogin, detail: copy.current.needLoginErGen, action: 'login' })
      return
    }

    const text = describe.trim()
    const submittedVersion = descriptionVersion.current
    const length = Array.from(text).length
    if (length === 0) {
      setDescribeError(copy.current.describeEmptyEr)
      return
    }
    if (length > DESCRIBE_LIMIT) {
      setDescribeError(copy.current.describeOver(DESCRIBE_LIMIT, length))
      return
    }
    if (!emptyDraft && (spec !== lastGeneratedSpec.current || savedPositions)) {
      const summary = copy.current.summaryEr(spec.entities.length, spec.relations.length)
      const confirmed = window.confirm(copy.current.confirmReplaceEr(summary))
      if (!confirmed) {
        setNotice({ title: copy.current.cancelledKeep, items: [] })
        return
      }
    }

    const controller = new AbortController()
    generationController.current = controller
    busy.generatingRef.current = true
    setGenerating(true)
    setDescribeError(null)
    setError(null)
    setNotice(null)
    try {
      const { spec: rawSpec, acceptance } = await generateSpec(text, token, controller.signal)
      controller.signal.throwIfAborted()
      const parsed = parseSpec(rawSpec)
      if (!parsed.ok) {
        setError({
          title: copy.current.modelSpecBad,
          detail: parsed.error.replace(/\s*当前草稿和预览都已保留。?\s*$/, '').trim() || copy.current.adjustRetry,
          action: 'channel',
          keptPreview: true,
        })
        return
      }
      let cancelled = false
      const adoptSpec = () => {
        setSpec(parsed.spec)
        setErSource(text)
        retainAcceptance('er', acceptance, parsed.spec, text)
        setPositionsById(undefined)
        setRelationPositionsById(undefined)
        setAttributePositionsById(undefined)
        setTab('overview')
      }
      if (acceptance?.status === 'rejected_structure') {
        setError({ title: copy.current.modelSpecBad, detail: acceptance.findings.map((f) => f.message).join('；'), keptPreview: true })
      }
      const rendered = acceptance?.status === 'rejected_structure' ? false : await renderDraft(parsed.spec, undefined, () => {
        controller.signal.throwIfAborted()
        if (currentSpec.current !== spec && !window.confirm(copy.current.confirmReplaceWhileWaiting)) {
          cancelled = true
          return false
        }
        adoptSpec()
        lastGeneratedSpec.current = parsed.spec
        return true
      }, undefined, undefined, { format, ratio, renderStyle, signal: controller.signal })
      controller.signal.throwIfAborted()
      if (cancelled) {
        setNotice({ title: copy.current.cancelledKeepDraft, items: [] })
        return
      }
      const needsRestore = !rendered && (!emptyDraft || currentSpec.current !== spec)
      if (!rendered && !needsRestore) adoptSpec()
      if (rendered && descriptionVersion.current === submittedVersion) setDescribe('')
      setNotice({
        title: copy.current.genErDone(rendered, parsed.spec.entities.length, parsed.spec.relations.length),
        items: [rendered ? copy.current.nextSystem : needsRestore ? copy.current.newSpecNotRendered : copy.current.specKept, ...parsed.notices],
        action: rendered
          ? {
              label: copy.current.viewResult,
              run: scrollToPreview,
            }
          : needsRestore ? {
              label: copy.current.loadGenerated,
              run: () => {
                if (busy.submitting.current || busy.generatingRef.current || !window.confirm(copy.current.confirmLoadGenerated)) return
                adoptSpec()
                setNotice({ title: copy.current.loadedErSpec, items: [...parsed.notices] })
              },
            } : undefined,
      })
    } catch (caught) {
      if (controller.signal.aborted) {
        setNotice({ title: copy.current.generationStopped, items: [copy.current.generationStopHint] })
        return
      }
      const detail = caught instanceof ApiError ? caught.message : ((caught as Error)?.message ?? copy.current.unknownError)
      const needLogin = caught instanceof ApiError && caught.status === 401
      setError({
        title: needLogin ? copy.current.needLogin : copy.current.genFailed,
        detail,
        action: needLogin ? 'login' : 'channel',
        keptPreview: true,
      })
    } finally {
      generationController.current = null
      busy.generatingRef.current = false
      setGenerating(false)
    }
  }, [
    attachUseCaseReview,
    busy,
    copy,
    currentSeqSpec,
    currentSpec,
    currentUcSpec,
    describe,
    descriptionVersion,
    diagramKind,
    emptyDraft,
    emptySeqDraft,
    emptyUcDraft,
    format,
    lastGeneratedSeqSpec,
    lastGeneratedSpec,
    lastGeneratedUcSpec,
    ratio,
    renderDraft,
    renderSequenceDraft,
    renderStyle,
    renderUseCaseDraft,
    retainAcceptance,
    savedPositions,
    seqDescribe,
    seqSpec,
    setAttributePositionsById,
    setDescribe,
    setDescribeError,
    setErSource,
    setError,
    setGenerating,
    setNotice,
    setPositionsById,
    setRelationPositionsById,
    setSeqDescribe,
    setSeqDescribeError,
    setSeqManualOpen,
    setSeqPositionsById,
    setSeqSource,
    setSeqSpec,
    setSpec,
    setTab,
    setUcDescribe,
    setUcDescribeError,
    setUcLabelPositionsById,
    setUcManualOpen,
    setUcPositionsById,
    setUcSource,
    setUcSpec,
    spec,
    token,
    ucDescribe,
    ucSpec,
  ])

  const loadErSample = async () => {
    if (busy.generatingRef.current || busy.submitting.current) return
    if (!emptyErDraft) {
      const summary = copy.current.summaryEr(spec.entities.length, spec.relations.length)
      const confirmed = window.confirm(copy.current.confirmSampleEr(summary))
      if (!confirmed) {
        setNotice({ title: copy.current.cancelledKeep, items: [] })
        return
      }
    }
    const sample = readSample()
    setDiagramKind('er')
    setSpec(sample.spec)
    setErSource('')
    setPositionsById(undefined)
    setRelationPositionsById(undefined)
    setAttributePositionsById(undefined)
    setResult(null)
    setError(null)
    setTab('overview')
    lastGeneratedSpec.current = sample.spec
    const rendered = token ? await renderDraft(sample.spec) : false
    setNotice({
      title: rendered
        ? copy.current.sampleLoadedEr(true, sample.spec.entities.length, sample.spec.relations.length)
        : copy.current.sampleLoadedEr(false, sample.spec.entities.length, sample.spec.relations.length),
      items: rendered
        ? sample.notices
        : [token ? copy.current.specReadyRender : copy.current.specReadyLogin, ...sample.notices],
      action: token
        ? {
            label: copy.current.viewPreview,
            run: scrollToPreview,
          }
        : { label: copy.current.goLogin, run: onLogin },
    })
  }

  const loadUseCaseSample = async () => {
    if (busy.generatingRef.current || busy.submitting.current) return
    if (!emptyUcDraft) {
      const summary = copy.current.summaryUc(ucSpec.actors.length, ucSpec.useCases.length)
      const confirmed = window.confirm(copy.current.confirmSampleUc(summary))
      if (!confirmed) {
        setNotice({ title: copy.current.cancelledKeep, items: [] })
        return
      }
    }
    const sample = readUseCaseSample()
    setDiagramKind('usecase')
    setUcSpec(sample.spec)
    setUcSource('')
    setUcReview(null)
    setUcPositionsById(undefined)
    setUcLabelPositionsById(undefined)
    setUcManualOpen(true)
    setUcResult(null)
    setError(null)
    lastGeneratedUcSpec.current = sample.spec
    const rendered = token ? await renderUseCaseDraft(sample.spec) : false
    const depCount = sample.spec.dependencies.length
    setNotice({
      title: rendered
        ? copy.current.sampleLoadedUc(true, sample.spec.actors.length, sample.spec.useCases.length)
        : copy.current.sampleLoadedUcDetail(
            sample.spec.actors.length,
            sample.spec.useCases.length,
            sample.spec.links.length,
            depCount,
          ),
      items: rendered
        ? sample.notices
        : [token ? copy.current.specReadyRelayout : copy.current.specReadyLogin, ...sample.notices],
      action: token
        ? {
            label: copy.current.viewPreview,
            run: scrollToPreview,
          }
        : { label: copy.current.goLogin, run: onLogin },
    })
  }

  const loadSequenceSample = async () => {
    if (busy.generatingRef.current || busy.submitting.current) return
    if (!emptySeqDraft) {
      const summary = copy.current.summarySeq(seqSpec.participants.length, seqSpec.messages.length)
      const confirmed = window.confirm(copy.current.confirmSampleSeq(summary))
      if (!confirmed) {
        setNotice({ title: copy.current.cancelledKeep, items: [] })
        return
      }
    }
    const sample = readSequenceSample()
    setDiagramKind('sequence')
    setSeqSpec(sample.spec)
    setSeqSource('')
    setSeqPositionsById(undefined)
    setSeqManualOpen(true)
    setSeqResult(null)
    setError(null)
    setTab('overview')
    lastGeneratedSeqSpec.current = sample.spec
    const rendered = token ? await renderSequenceDraft(sample.spec) : false
    setNotice({
      title: copy.current.sampleLoadedSeq(
        rendered,
        sample.spec.participants.length,
        sample.spec.messages.length,
      ),
      items: rendered
        ? sample.notices
        : [token ? copy.current.specReadyRelayout : copy.current.specReadyLogin, ...sample.notices],
      action: token
        ? {
            label: copy.current.viewPreview,
            run: scrollToPreview,
          }
        : { label: copy.current.goLogin, run: onLogin },
    })
  }

  const handleLoadSample = async () => {
    if (isSequence) await loadSequenceSample()
    else if (isUseCase) await loadUseCaseSample()
    else await loadErSample()
  }

  const stopGeneration = () => {
    generationController.current?.abort()
  }

  return {
    handleGenerate,
    handleLoadSample,
    loadErSample,
    loadUseCaseSample,
    loadSequenceSample,
    stopGeneration,
  }
}
