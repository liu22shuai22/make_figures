import { useCallback, useMemo, useRef } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { kindSetter } from '../kindState'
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
import { loadKindDraft, scrollToPreview } from '../workbenchUi'

type Setter<T> = Dispatch<SetStateAction<T>>
type PositionsSetter = Dispatch<SetStateAction<DiagramPositions | undefined>>

type RenderOptions = Pick<WorkbenchDraftSnapshot, 'format' | 'ratio' | 'renderStyle'> & {
  signal?: AbortSignal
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
  describeByKind: Record<DiagramKind, string>
  setDescribeByKind: Setter<Record<DiagramKind, string>>
  setDescribeErrorByKind: Setter<Record<DiagramKind, string | null>>
  setSourceByKind: Setter<Record<DiagramKind, string>>
  setResultByKind: Setter<Record<DiagramKind, RenderResult | null>>
  setManualOpenByKind: Setter<Record<DiagramKind, boolean>>
  spec: SpecDraft
  ucSpec: UseCaseSpecDraft
  seqSpec: SequenceSpecDraft
  setSpec: Setter<SpecDraft>
  setUcSpec: Setter<UseCaseSpecDraft>
  setSeqSpec: Setter<SequenceSpecDraft>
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

type ParsedOk<T> = { ok: true; spec: T; notices: string[] }
type ParsedFail = { ok: false; error: string }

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
    describeByKind,
    setDescribeByKind,
    setDescribeErrorByKind,
    setSourceByKind,
    setResultByKind,
    setManualOpenByKind,
    spec,
    ucSpec,
    seqSpec,
    setSpec,
    setUcSpec,
    setSeqSpec,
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
    setUcReview,
    setGenerating,
    setError,
    setNotice,
    setTab,
    retainAcceptance,
    attachUseCaseReview,
  } = args

  const describe = describeByKind.er
  const ucDescribe = describeByKind.usecase
  const seqDescribe = describeByKind.sequence
  const setDescribe = useMemo(() => kindSetter(setDescribeByKind, 'er'), [setDescribeByKind])
  const setUcDescribe = useMemo(() => kindSetter(setDescribeByKind, 'usecase'), [setDescribeByKind])
  const setSeqDescribe = useMemo(() => kindSetter(setDescribeByKind, 'sequence'), [setDescribeByKind])
  const setDescribeError = useMemo(() => kindSetter(setDescribeErrorByKind, 'er'), [setDescribeErrorByKind])
  const setUcDescribeError = useMemo(() => kindSetter(setDescribeErrorByKind, 'usecase'), [setDescribeErrorByKind])
  const setSeqDescribeError = useMemo(() => kindSetter(setDescribeErrorByKind, 'sequence'), [setDescribeErrorByKind])
  const setErSource = useMemo(() => kindSetter(setSourceByKind, 'er'), [setSourceByKind])
  const setUcSource = useMemo(() => kindSetter(setSourceByKind, 'usecase'), [setSourceByKind])
  const setSeqSource = useMemo(() => kindSetter(setSourceByKind, 'sequence'), [setSourceByKind])
  const setResult = useMemo(() => kindSetter(setResultByKind, 'er'), [setResultByKind])
  const setUcResult = useMemo(() => kindSetter(setResultByKind, 'usecase'), [setResultByKind])
  const setSeqResult = useMemo(() => kindSetter(setResultByKind, 'sequence'), [setResultByKind])
  const setUcManualOpen = useMemo(() => kindSetter(setManualOpenByKind, 'usecase'), [setManualOpenByKind])
  const setSeqManualOpen = useMemo(() => kindSetter(setManualOpenByKind, 'sequence'), [setManualOpenByKind])

  const { renderDraft, renderUseCaseDraft, renderSequenceDraft } = render
  const generationController = useRef<AbortController | null>(null)
  const renderOpts = (): RenderOptions => ({ format, ratio, renderStyle })

  const runGenerate = useCallback(async <T,>(cfg: {
    setDescribeError: Setter<string | null>
    loginDetail: string
    text: string
    emptyMsg: string
    shouldConfirmReplace: boolean
    confirmReplace: () => boolean
    request: (signal: AbortSignal) => Promise<{
      rawSpec: unknown
      reviewNotes?: string[]
      acceptance?: Acceptance
    }>
    parse: (raw: unknown) => ParsedOk<T> | ParsedFail
    formatParseError?: (error: string) => string
    prepare?: (parsed: ParsedOk<T>, text: string) => void
    adopt: (parsed: ParsedOk<T>, text: string, acceptance: Acceptance | undefined) => void
    /** 提交前额外副作用（如清 positions） */
    beforeAdoptInCommit?: () => void
    /** commit 成功后额外副作用（如记 lastGenerated） */
    afterAdoptInCommit?: (parsed: ParsedOk<T>) => void
    renderWithCommit: (
      spec: T,
      commit: () => boolean,
      signal: AbortSignal,
    ) => Promise<boolean>
    isDraftUnchanged: () => boolean
    emptyForRestore: boolean
    clearDescribe: () => void
    buildNotice: (args: {
      rendered: boolean
      needsRestore: boolean
      parsed: ParsedOk<T>
      reviewNotes: string[]
      adopt: () => void
    }) => Notice
  }) => {
    if (!token) {
      cfg.setDescribeError(null)
      setError({ title: copy.current.needLogin, detail: cfg.loginDetail, action: 'login' })
      return
    }
    const text = cfg.text.trim()
    const submittedVersion = descriptionVersion.current
    const length = Array.from(text).length
    if (length === 0) {
      cfg.setDescribeError(cfg.emptyMsg)
      return
    }
    if (length > DESCRIBE_LIMIT) {
      cfg.setDescribeError(copy.current.describeOver(DESCRIBE_LIMIT, length))
      return
    }
    if (cfg.shouldConfirmReplace && !cfg.confirmReplace()) {
      setNotice({ title: copy.current.cancelledKeep, items: [] })
      return
    }

    const controller = new AbortController()
    generationController.current = controller
    busy.generatingRef.current = true
    setGenerating(true)
    cfg.setDescribeError(null)
    setError(null)
    setNotice(null)
    try {
      const { rawSpec, reviewNotes = [], acceptance } = await cfg.request(controller.signal)
      controller.signal.throwIfAborted()
      const parsed = cfg.parse(rawSpec)
      if (!parsed.ok) {
        const detail = (cfg.formatParseError?.(parsed.error) ?? parsed.error) || copy.current.adjustRetry
        setError({
          title: copy.current.modelSpecBad,
          detail,
          action: 'channel',
          keptPreview: true,
        })
        return
      }
      cfg.prepare?.(parsed, text)
      let cancelled = false
      const adopt = () => cfg.adopt(parsed, text, acceptance)
      if (acceptance?.status === 'rejected_structure') {
        setError({
          title: copy.current.modelSpecBad,
          detail: acceptance.findings.map((f) => f.message).join('；'),
          keptPreview: true,
        })
      }
      const rendered = acceptance?.status === 'rejected_structure'
        ? false
        : await cfg.renderWithCommit(parsed.spec, () => {
            controller.signal.throwIfAborted()
            if (!cfg.isDraftUnchanged() && !window.confirm(copy.current.confirmReplaceWhileWaiting)) {
              cancelled = true
              return false
            }
            cfg.beforeAdoptInCommit?.()
            adopt()
            cfg.afterAdoptInCommit?.(parsed)
            return true
          }, controller.signal)
      controller.signal.throwIfAborted()
      if (cancelled) {
        setNotice({ title: copy.current.cancelledKeepDraft, items: [] })
        return
      }
      const needsRestore = !rendered && (!cfg.emptyForRestore || !cfg.isDraftUnchanged())
      if (!rendered && !needsRestore) adopt()
      if (rendered && descriptionVersion.current === submittedVersion) cfg.clearDescribe()
      setNotice(cfg.buildNotice({ rendered, needsRestore, parsed, reviewNotes, adopt }))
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
      const next = busy.pendingRender?.current
      if (busy.pendingRender) busy.pendingRender.current = null
      if (next) queueMicrotask(next)
    }
  }, [busy, copy, descriptionVersion, setError, setGenerating, setNotice, token])

  const handleGenerate = useCallback(async () => {
    if (busy.generatingRef.current || busy.submitting.current) return
    const opts = { ...renderOpts(), signal: undefined as AbortSignal | undefined }

    if (diagramKind === 'usecase') {
      await runGenerate<UseCaseSpecDraft>({
        setDescribeError: setUcDescribeError,
        loginDetail: copy.current.needLoginUcGen,
        text: ucDescribe,
        emptyMsg: copy.current.describeEmptyUc,
        shouldConfirmReplace: !emptyUcDraft && ucSpec !== lastGeneratedUcSpec.current,
        confirmReplace: () => {
          const summary = copy.current.summaryUc(ucSpec.actors.length, ucSpec.useCases.length)
          return window.confirm(copy.current.confirmReplaceUc(summary))
        },
        request: async (signal) => {
          const { spec: rawSpec, reviewNotes, acceptance } = await generateUseCaseSpec(textOr(ucDescribe), token!, signal)
          return { rawSpec, reviewNotes, acceptance }
        },
        parse: parseUseCaseSpec,
        adopt: (parsed, text, acceptance) => {
          const review = requestUseCaseReview(text, parsed.spec, token!, copy.current.reviewUnavailable)
          setUcSpec(parsed.spec)
          setUcSource(text)
          retainAcceptance('usecase', acceptance, parsed.spec, text)
          attachUseCaseReview(text, parsed.spec, review)
          lastGeneratedUcSpec.current = parsed.spec
          setUcPositionsById(undefined)
          setUcLabelPositionsById(undefined)
          setUcManualOpen(true)
          setTab('overview')
        },
        renderWithCommit: (next, commit, signal) =>
          renderUseCaseDraft(next, undefined, commit, undefined, { ...opts, signal }),
        isDraftUnchanged: () => currentUcSpec.current === ucSpec,
        emptyForRestore: emptyUcDraft,
        clearDescribe: () => setUcDescribe(''),
        buildNotice: ({ rendered, needsRestore, parsed, reviewNotes, adopt }) => ({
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
            ? { label: copy.current.viewResult, run: scrollToPreview }
            : needsRestore
              ? {
                  label: copy.current.loadGenerated,
                  run: () => {
                    if (busy.submitting.current || busy.generatingRef.current || !window.confirm(copy.current.confirmLoadGenerated)) return
                    adopt()
                    setNotice({
                      title: copy.current.loadedUcSpec,
                      items: [...reviewNotes.map((note) => copy.current.pendingConfirm(note)), ...parsed.notices],
                    })
                  },
                }
              : undefined,
        }),
      })
      return
    }

    if (diagramKind === 'sequence') {
      await runGenerate<SequenceSpecDraft>({
        setDescribeError: setSeqDescribeError,
        loginDetail: copy.current.needLoginSeqGen,
        text: seqDescribe,
        emptyMsg: copy.current.describeEmptySeq,
        shouldConfirmReplace: !emptySeqDraft && seqSpec !== lastGeneratedSeqSpec.current,
        confirmReplace: () => {
          const summary = copy.current.summarySeq(seqSpec.participants.length, seqSpec.messages.length)
          return window.confirm(copy.current.confirmReplaceSeq(summary))
        },
        request: async (signal) => {
          const { spec: rawSpec, acceptance } = await generateSequenceSpec(textOr(seqDescribe), token!, signal)
          return { rawSpec, acceptance }
        },
        parse: parseSequenceSpec,
        adopt: (parsed, text) => {
          setSeqSpec(parsed.spec)
          setSeqSource(text)
          lastGeneratedSeqSpec.current = parsed.spec
          setSeqManualOpen(true)
          setTab('overview')
        },
        beforeAdoptInCommit: () => setSeqPositionsById(undefined),
        renderWithCommit: (next, commit, signal) =>
          renderSequenceDraft(next, undefined, commit, { ...opts, signal }),
        isDraftUnchanged: () => currentSeqSpec.current === seqSpec,
        emptyForRestore: emptySeqDraft,
        clearDescribe: () => setSeqDescribe(''),
        buildNotice: ({ rendered, needsRestore, parsed, adopt }) => ({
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
            ? { label: copy.current.viewResult, run: scrollToPreview }
            : needsRestore
              ? {
                  label: copy.current.loadGenerated,
                  run: () => {
                    if (busy.submitting.current || busy.generatingRef.current || !window.confirm(copy.current.confirmLoadGenerated)) return
                    adopt()
                    setNotice({ title: copy.current.loadedSeqSpec, items: [...parsed.notices] })
                  },
                }
              : undefined,
        }),
      })
      return
    }

    await runGenerate<SpecDraft>({
      setDescribeError,
      loginDetail: copy.current.needLoginErGen,
      text: describe,
      emptyMsg: copy.current.describeEmptyEr,
      shouldConfirmReplace: !emptyDraft && (spec !== lastGeneratedSpec.current || !!savedPositions),
      confirmReplace: () => {
        const summary = copy.current.summaryEr(spec.entities.length, spec.relations.length)
        return window.confirm(copy.current.confirmReplaceEr(summary))
      },
      request: async (signal) => {
        const { spec: rawSpec, acceptance } = await generateSpec(textOr(describe), token!, signal)
        return { rawSpec, acceptance }
      },
      parse: parseSpec,
      formatParseError: (error) =>
        error.replace(/\s*当前草稿和预览都已保留。?\s*$/, '').trim(),
      adopt: (parsed, text, acceptance) => {
        setSpec(parsed.spec)
        setErSource(text)
        retainAcceptance('er', acceptance, parsed.spec, text)
        lastGeneratedSpec.current = parsed.spec
        setPositionsById(undefined)
        setRelationPositionsById(undefined)
        setAttributePositionsById(undefined)
        setTab('overview')
      },
      renderWithCommit: (next, commit, signal) =>
        renderDraft(next, undefined, commit, undefined, undefined, { ...opts, signal }),
      isDraftUnchanged: () => currentSpec.current === spec,
      emptyForRestore: emptyDraft,
      clearDescribe: () => setDescribe(''),
      buildNotice: ({ rendered, needsRestore, parsed, adopt }) => ({
        title: copy.current.genErDone(rendered, parsed.spec.entities.length, parsed.spec.relations.length),
        items: [
          rendered ? copy.current.nextSystem : needsRestore ? copy.current.newSpecNotRendered : copy.current.specKept,
          ...parsed.notices,
        ],
        action: rendered
          ? { label: copy.current.viewResult, run: scrollToPreview }
          : needsRestore
            ? {
                label: copy.current.loadGenerated,
                run: () => {
                  if (busy.submitting.current || busy.generatingRef.current || !window.confirm(copy.current.confirmLoadGenerated)) return
                  adopt()
                  setNotice({ title: copy.current.loadedErSpec, items: [...parsed.notices] })
                },
              }
            : undefined,
      }),
    })
  }, [
    attachUseCaseReview,
    busy,
    copy,
    currentSeqSpec,
    currentSpec,
    currentUcSpec,
    describe,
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
    runGenerate,
    savedPositions,
    seqDescribe,
    seqSpec,
    setAttributePositionsById,
    setDescribe,
    setDescribeError,
    setErSource,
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

  const sampleLoginOrPreview = (): Notice['action'] =>
    token
      ? { label: copy.current.viewPreview, run: scrollToPreview }
      : { label: copy.current.goLogin, run: onLogin }

  const loadSampleDraft = (opts: {
    empty: boolean
    confirm: () => boolean
    apply: () => void
    render?: () => Promise<boolean>
    notice: (rendered: boolean) => Notice
  }) =>
    loadKindDraft({
      busy,
      empty: opts.empty,
      confirm: opts.confirm,
      onCancel: () => setNotice({ title: copy.current.cancelledKeep, items: [] }),
      apply: opts.apply,
      render: opts.render,
      notice: opts.notice,
      setNotice,
    })

  const loadErSample = async () => {
    const sample = readSample()
    await loadSampleDraft({
      empty: emptyErDraft,
      confirm: () => {
        const summary = copy.current.summaryEr(spec.entities.length, spec.relations.length)
        return window.confirm(copy.current.confirmSampleEr(summary))
      },
      apply: () => {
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
      },
      render: token ? () => renderDraft(sample.spec) : undefined,
      notice: (rendered) => ({
        title: copy.current.sampleLoadedEr(rendered, sample.spec.entities.length, sample.spec.relations.length),
        items: rendered
          ? sample.notices
          : [token ? copy.current.specReadyRender : copy.current.specReadyLogin, ...sample.notices],
        action: sampleLoginOrPreview(),
      }),
    })
  }

  const loadUseCaseSample = async () => {
    const sample = readUseCaseSample()
    await loadSampleDraft({
      empty: emptyUcDraft,
      confirm: () => {
        const summary = copy.current.summaryUc(ucSpec.actors.length, ucSpec.useCases.length)
        return window.confirm(copy.current.confirmSampleUc(summary))
      },
      apply: () => {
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
      },
      render: token ? () => renderUseCaseDraft(sample.spec) : undefined,
      notice: (rendered) => {
        const depCount = sample.spec.dependencies.length
        return {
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
          action: sampleLoginOrPreview(),
        }
      },
    })
  }

  const loadSequenceSample = async () => {
    const sample = readSequenceSample()
    await loadSampleDraft({
      empty: emptySeqDraft,
      confirm: () => {
        const summary = copy.current.summarySeq(seqSpec.participants.length, seqSpec.messages.length)
        return window.confirm(copy.current.confirmSampleSeq(summary))
      },
      apply: () => {
        setDiagramKind('sequence')
        setSeqSpec(sample.spec)
        setSeqSource('')
        setSeqPositionsById(undefined)
        setSeqManualOpen(true)
        setSeqResult(null)
        setError(null)
        setTab('overview')
        lastGeneratedSeqSpec.current = sample.spec
      },
      render: token ? () => renderSequenceDraft(sample.spec) : undefined,
      notice: (rendered) => ({
        title: copy.current.sampleLoadedSeq(
          rendered,
          sample.spec.participants.length,
          sample.spec.messages.length,
        ),
        items: rendered
          ? sample.notices
          : [token ? copy.current.specReadyRelayout : copy.current.specReadyLogin, ...sample.notices],
        action: sampleLoginOrPreview(),
      }),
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

function textOr(value: string) {
  return value.trim()
}
