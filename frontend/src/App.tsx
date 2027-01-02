import { draftPreview } from './compareDrafts'
import { renderResult } from './compareGenerate'
import { renderSpec, renderSequenceSpec, renderUseCaseSpec } from './api'
import { toJsonSpec } from './spec'
import { toSequenceJson } from './sequenceSpec'
import { toUseCaseJson } from './usecaseSpec'
import { useImperativeHandle, type Ref } from 'react'
import type { CompareReader } from './compareDrafts'
import type { EditDraft } from './assistantEdits'
import { reportIsCurrent, type SkillReport } from './assistantReview'
import { type Acceptance, type LayoutQuality } from './generationFeedback'
import { DEFAULT_RENDER_STYLE, type RenderStyle } from './types'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import PreviewPanel from './components/PreviewPanel'
import type { AssistantDraft } from './components/ModelAssistant'
import WorkbenchEditorPanel from './components/WorkbenchEditorPanel'
import WorkbenchMessages from './components/WorkbenchMessages'
import WorkbenchTopbar from './components/WorkbenchTopbar'
import { useLocale } from './LocaleContext'
import {
  fetchRenderFonts,
  safeFontFallback,
  type RenderFontOption,
} from './api'
import { type UseCaseReviewOutcome } from './components/UseCaseReviewPanel'
import { fetchProviders, type ProviderPublic } from './providersApi'
import {
  WORKBENCH_DRAFT_VERSION,
  emptyWorkbenchSnapshot,
  isEmptyErSpec,
  isEmptySeqSpec,
  isEmptyUcSpec,
  type WorkbenchDraftSnapshot,
} from './workbenchDraft'
import { useWorkbenchDraft } from './hooks/useWorkbenchDraft'
import { useWorkbenchFileIo } from './hooks/useWorkbenchFileIo'
import { useWorkbenchGenerate } from './hooks/useWorkbenchGenerate'
import { useWorkbenchRender } from './hooks/useWorkbenchRender'
import { useWorkbenchSpecEditors } from './hooks/useWorkbenchSpecEditors'
import {
  positionsByName,
  signatureOf,
  attributePoints,
  validateSpec,
} from './spec'
import {
  EMPTY_SEQUENCE_SPEC,
  signatureOfSequence,
  validateSequenceSpec,
} from './sequenceSpec'
import {
  EMPTY_USECASE_SPEC,
  signatureOfUseCase,
  validateUseCaseSpec,
} from './usecaseSpec'
import type {
  CanvasRatio,
  DiagramKind,
  DiagramPositions,
  ImageFormat,
  RenderResult,
  SequenceSpecDraft,
  SpecDraft,
  UseCaseSpecDraft,
  WorkbenchCommand,
} from './types'
import {
  EMPTY_SPEC,
  requestUseCaseReview,
  type DraftReview,
  type Notice,
  type WorkbenchError,
} from './workbenchTypes'
import { emptyKindRecord } from './kindState'

interface AppProps {
  /** 欢迎页传来的一次性指令：聚焦描述框，或载入选课样例 */
  command?: WorkbenchCommand | null
  selectedKind?: { kind: DiagramKind; nonce: number }
  compareReader: Ref<CompareReader>
  onOpenCompare: () => void
  onDiagramKindChange?: (kind: DiagramKind) => void
  onFlow?: () => void
  onHome: () => void
  onUsage: () => void
  onLogin: () => void
  /** 当前登录用户名；null 表示未登录。工作台不展示用户名，只在未登录时给出登录入口 */
  username: string | null
  token?: string
  /** False while keep-alive shell hides this workbench. */
  active?: boolean
  onOpenApiPlatform: () => void
  onAssistantDraft: (draft: AssistantDraft) => void
  onReview: () => void
  onPapers?: () => void
}

export default function App({ compareReader, command, selectedKind, onOpenCompare, onDiagramKindChange, onFlow, onHome, onUsage, onLogin, username, token, active = true, onOpenApiPlatform, onAssistantDraft, onReview, onPapers }: AppProps) {
  const { app: t } = useLocale()
  const [acceptances, setAcceptances] = useState<Partial<Record<DiagramKind, { acceptance: Acceptance; report: SkillReport }>>>({})
  const [layoutFeedback, setLayoutFeedback] = useState<Partial<Record<DiagramKind, LayoutQuality>>>({})
  useEffect(() => { setAcceptances({}); setLayoutFeedback({}) }, [username])
  const retainAcceptance = (kind: DiagramKind, acceptance: Acceptance | undefined, source: EditDraft, text: string) => {
    setAcceptances(current => ({ ...current, [kind]: acceptance ? { acceptance, report: {
      skillId: kind === 'er' ? 'er-design-review' : 'uml-usecase-review', findings: acceptance.findings,
      kind, source, sourceText: text, token,
    } } : undefined }))
  }
  const copy = useRef(t)
  copy.current = t
  const [diagramKind, setDiagramKind] = useState<DiagramKind>('er')
  useEffect(() => {
    onDiagramKindChange?.(diagramKind)
  }, [diagramKind, onDiagramKindChange])
  const isUseCase = diagramKind === 'usecase'
  const isSequence = diagramKind === 'sequence'

  const [spec, setSpec] = useState<SpecDraft>(EMPTY_SPEC)
  const [ucSpec, setUcSpec] = useState<UseCaseSpecDraft>(EMPTY_USECASE_SPEC)
  const [seqSpec, setSeqSpec] = useState<SequenceSpecDraft>(EMPTY_SEQUENCE_SPEC)
  const [ucReview, setUcReview] = useState<DraftReview | null>(null)
  const [positionsById, setPositionsById] = useState<DiagramPositions>()
  const [relationPositionsById, setRelationPositionsById] = useState<DiagramPositions>()
  const [attributePositionsById, setAttributePositionsById] = useState<DiagramPositions>()
  const [ucPositionsById, setUcPositionsById] = useState<DiagramPositions>()
  const [ucLabelPositionsById, setUcLabelPositionsById] = useState<DiagramPositions>()
  const [seqPositionsById, setSeqPositionsById] = useState<DiagramPositions>()
  const [format, setFormat] = useState<ImageFormat>('png')
  const [renderStyle, setRenderStyle] = useState<RenderStyle>(DEFAULT_RENDER_STYLE)
  // Until /api/fonts returns, only show the safe default — full catalog would advertise missing host fonts (F-02).
  const [fontOptions, setFontOptions] = useState<RenderFontOption[]>(() => safeFontFallback())
  const [ratio, setRatio] = useState<CanvasRatio>('auto')
  const [loading, setLoading] = useState(false)
  const [resultByKind, setResultByKind] = useState(() => emptyKindRecord<RenderResult | null>(null))
  const [error, setError] = useState<WorkbenchError | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [tab, setTab] = useState('overview')
  const [locatedId, setLocatedId] = useState<string>()

  /** 自然语言生成 / 来源 / 错误 / 手动编辑区：三种图各留一份 */
  const [describeByKind, setDescribeByKind] = useState(() => emptyKindRecord(''))
  const [sourceByKind, setSourceByKind] = useState(() => emptyKindRecord(''))
  const [describeErrorByKind, setDescribeErrorByKind] = useState(() => emptyKindRecord<string | null>(null))
  const [generating, setGenerating] = useState(false)
  const [activeChannel, setActiveChannel] = useState<ProviderPublic | null>(null)
  /** 空草稿时默认收起手动编辑区，避免冷启动被实体/联系空壳占满 */
  const [manualOpenByKind, setManualOpenByKind] = useState(() => emptyKindRecord(false))

  const fileInput = useRef<HTMLInputElement>(null)

  function attachUseCaseReview(text: string, draft: UseCaseSpecDraft, result: Promise<UseCaseReviewOutcome>) {
    const pending: DraftReview = { draft, text, outcome: null }
    setUcReview(pending)
    void result.then((outcome) => {
      setUcReview((current) => current === pending ? { ...pending, outcome } : current)
    })
  }

  const refreshActiveChannel = useCallback(async () => {
    if (!token) {
      setActiveChannel(null)
      return
    }
    try {
      const payload = await fetchProviders(token)
      const active =
        payload.providers.find((item) => item.id === payload.active_id) || payload.providers[0] || null
      setActiveChannel(active)
    } catch {
      /* 工作台不因渠道读取失败打断主流程 */
    }
  }, [token])

  useEffect(() => {
    void refreshActiveChannel()
  }, [refreshActiveChannel])

  useEffect(() => {
    const controller = new AbortController()
    void fetchRenderFonts(controller.signal).then((fonts) => {
      setFontOptions(fonts)
      setRenderStyle((current) =>
        fonts.some((item) => item.id === current.font)
          ? current
          : { ...current, font: fonts[0]?.id || DEFAULT_RENDER_STYLE.font },
      )
    })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const onFocus = () => void refreshActiveChannel()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshActiveChannel()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refreshActiveChannel])
  // 状态更新是异步的，用 ref 同步拦住连点导致的重复提交
  const submitting = useRef(false)
  const generatingRef = useRef(false)
  const pendingRender = useRef<(() => void) | null>(null)
  // Render callbacks are published to the parent assistant. Keep their shared refs stable.
  const busy = useMemo(
    () => ({ generatingRef, submitting, pendingRender }),
    [generatingRef, submitting, pendingRender],
  )
  const originalByKind = useRef(emptyKindRecord<RenderResult | null>(null))
  const currentSpec = useRef(spec)
  const currentUcSpec = useRef(ucSpec)
  const currentSeqSpec = useRef(seqSpec)
  const lastGeneratedSpec = useRef<SpecDraft | null>(null)
  const lastGeneratedUcSpec = useRef<UseCaseSpecDraft | null>(null)
  const lastGeneratedSeqSpec = useRef<SequenceSpecDraft | null>(null)
  const descriptionVersion = useRef(0)
  useLayoutEffect(() => { currentSpec.current = spec }, [spec])
  useLayoutEffect(() => { currentUcSpec.current = ucSpec }, [ucSpec])
  useLayoutEffect(() => { currentSeqSpec.current = seqSpec }, [seqSpec])

  const locateSpec = useCallback((id: string) => {
    setManualOpenByKind(emptyKindRecord(true))
    setLocatedId(id)
    const locate = () => {
    const target = document.getElementById(`spec-${id}`)
    if (!target) return
    setLocatedId(id)
    target.focus({ preventScroll: true })
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ behavior: reduceMotion ? 'instant' : 'smooth', block: 'center', inline: 'nearest' })
    }
    window.requestAnimationFrame(() => window.requestAnimationFrame(locate))
  }, [])

  const emptyErDraft = !spec.title.trim() && !spec.entities.length && !spec.relations.length
  const emptyUcDraft =
    !ucSpec.title.trim() &&
    !ucSpec.system.trim() &&
    !ucSpec.actors.length &&
    !ucSpec.useCases.length &&
    !ucSpec.links.length &&
    !ucSpec.dependencies.length
  const emptySeqDraft = isEmptySeqSpec(seqSpec)
  const emptyDraft = isSequence ? emptySeqDraft : isUseCase ? emptyUcDraft : emptyErDraft
  const activeManualOpen = manualOpenByKind[diagramKind]

  const erIssues = useMemo(() => (emptyErDraft ? [] : validateSpec(spec)), [spec, emptyErDraft])
  const ucIssues = useMemo(() => (emptyUcDraft ? [] : validateUseCaseSpec(ucSpec)), [ucSpec, emptyUcDraft])
  const seqIssues = useMemo(() => (emptySeqDraft ? [] : validateSequenceSpec(seqSpec)), [seqSpec, emptySeqDraft])
  const issues = isSequence ? seqIssues : isUseCase ? ucIssues : erIssues
  const errors = useMemo(() => issues.filter((issue) => issue.level === 'error'), [issues])
  const warnings = useMemo(() => issues.filter((issue) => issue.level === 'warn'), [issues])
  const blocked = isSequence
    ? seqSpec.participants.length < 2 || !seqSpec.messages.length || errors.length > 0
    : isUseCase
      ? !ucSpec.actors.length || !ucSpec.useCases.length || errors.length > 0
      : !spec.entities.length || errors.length > 0

  const savedPositions = useMemo(
    () => positionsByName(spec.entities, positionsById),
    [spec.entities, positionsById],
  )
  const savedRelationPositions = useMemo(
    () => spec.relations.map(({ id }) => relationPositionsById?.[id] ?? null),
    [spec.relations, relationPositionsById],
  )
  const ucNodeIds = useMemo(
    () => [...ucSpec.actors.map((actor) => ({ id: actor.id, name: actor.name })),
      ...ucSpec.useCases.map((item) => ({ id: item.id, name: item.name }))],
    [ucSpec.actors, ucSpec.useCases],
  )
  const savedUcPositions = useMemo(
    () => positionsByName(ucNodeIds, ucPositionsById),
    [ucNodeIds, ucPositionsById],
  )
  const savedSeqPositions = useMemo(
    () => positionsByName(seqSpec.participants, seqPositionsById),
    [seqSpec.participants, seqPositionsById],
  )
  const draftSignature = useMemo(
    () => signatureOf(spec, savedPositions, savedRelationPositions, attributePoints(spec, attributePositionsById)),
    [spec, savedPositions, savedRelationPositions, attributePositionsById],
  )
  const savedUcLabelPositions = useMemo(
    () => ucSpec.dependencies.map(({ id, kind }) =>
      kind === 'generalize' ? null : ucLabelPositionsById?.[id] ?? null),
    [ucSpec.dependencies, ucLabelPositionsById],
  )
  const ucDraftSignature = useMemo(
    () => signatureOfUseCase(ucSpec, savedUcPositions, savedUcLabelPositions),
    [ucSpec, savedUcPositions, savedUcLabelPositions],
  )
  const seqDraftSignature = useMemo(
    () => signatureOfSequence(seqSpec, savedSeqPositions),
    [seqSpec, savedSeqPositions],
  )
  useImperativeHandle(compareReader, () => () => ({
    er: emptyErDraft ? undefined : {
      ...draftPreview(spec.title, draftSignature, resultByKind.er, erIssues,
        (key, signal) => renderSpec(toJsonSpec(spec, savedPositions, savedRelationPositions,
          attributePoints(spec, attributePositionsById)), 'png', ratio, key, renderStyle, signal)),
      capture: async (key, signal) => {
        const response = await renderSpec(toJsonSpec(spec, savedPositions, savedRelationPositions,
          attributePoints(spec, attributePositionsById)), 'png', ratio, key, renderStyle, signal)
        return { kind: 'er', spec, result: { ...renderResult(draftSignature, response), ratio, style: renderStyle },
          manual: { nodes: positionsById, relations: relationPositionsById, attributes: attributePositionsById } }
      },
    },
    usecase: emptyUcDraft ? undefined : {
      ...draftPreview(ucSpec.title || ucSpec.system, ucDraftSignature, resultByKind.usecase, ucIssues,
        (key, signal) => renderUseCaseSpec(toUseCaseJson(ucSpec, savedUcPositions, savedUcLabelPositions), 'png', ratio, key, renderStyle, signal)),
      capture: async (key, signal) => {
        const response = await renderUseCaseSpec(toUseCaseJson(ucSpec, savedUcPositions, savedUcLabelPositions), 'png', ratio, key, renderStyle, signal)
        return { kind: 'usecase', spec: ucSpec, result: { ...renderResult(ucDraftSignature, response), ratio, style: renderStyle },
          manual: { nodes: ucPositionsById, relations: ucLabelPositionsById } }
      },
    },
    sequence: emptySeqDraft ? undefined : {
      ...draftPreview(seqSpec.title, seqDraftSignature, resultByKind.sequence, seqIssues,
        (key, signal) => renderSequenceSpec(toSequenceJson(seqSpec, savedSeqPositions), 'png', ratio, key, renderStyle, signal)),
      capture: async (key, signal) => {
        const response = await renderSequenceSpec(toSequenceJson(seqSpec, savedSeqPositions), 'png', ratio, key, renderStyle, signal)
        return { kind: 'sequence', spec: seqSpec, result: { ...renderResult(seqDraftSignature, response), ratio, style: renderStyle },
          manual: { nodes: seqPositionsById } }
      },
    },
  }))
  const activeResult = resultByKind[diagramKind]
  const activeAcceptance = acceptances[diagramKind]
  const latestQuality = layoutFeedback[diagramKind]
  const acceptanceCurrent = !isSequence && activeAcceptance && reportIsCurrent(activeAcceptance.report,
    isUseCase ? ucSpec : spec,
    diagramKind,
    sourceByKind[diagramKind],
    token)
  const sameDraft = (() => {
    const active = resultByKind[diagramKind]
    if (!active) return false
    const signature = isSequence
      ? seqDraftSignature
      : isUseCase
        ? ucDraftSignature
        : draftSignature
    return active.signature === `${signature}|${active.format}`
  })()
  const ratioPending = activeResult !== null && activeResult.ratio !== ratio
  const stylePending = !!activeResult && JSON.stringify(activeResult.style ?? DEFAULT_RENDER_STYLE) !== JSON.stringify(renderStyle)
  const stale = activeResult !== null && (!sameDraft || activeResult.format !== format || ratioPending || stylePending)
  const activeSavedPositions = isSequence
    ? !!savedSeqPositions
    : isUseCase
      ? savedUcPositions || savedUcLabelPositions.some(Boolean)
      : savedPositions
  const formatOnly = !stylePending && sameDraft && !!activeSavedPositions && !ratioPending && !!activeResult && activeResult.format !== format
  const ratioOnly = !stylePending && sameDraft && ratioPending && !!activeResult && activeResult.format === format
  const renderLabel = ratioOnly
    ? t.applyRatio
    : formatOnly
      ? t.updateFormat
      : activeSavedPositions
        ? t.renderSaved
        : t.reLayout

  const {
    renderDraft,
    renderUseCaseDraft,
    renderSequenceDraft,
    applyCardinality,
    applyRename,
    applyRatio,
    renderCurrent,
    resetLayout,
    moveEntity,
    moveRelation,
  } = useWorkbenchRender({
    isSequence,
    isUseCase,
    token,
    copy,
    busy,
    format,
    ratio,
    renderStyle,
    ratioOnly,
    ratioPending,
    stale,
    spec,
    ucSpec,
    seqSpec,
    setSpec,
    setUcSpec,
    setSeqSpec,
    resultByKind,
    setResultByKind,
    originalByKind,
    currentSpec,
    currentUcSpec,
    currentSeqSpec,
    positionsById,
    relationPositionsById,
    attributePositionsById,
    ucPositionsById,
    ucLabelPositionsById,
    setPositionsById,
    setRelationPositionsById,
    setAttributePositionsById,
    setUcPositionsById,
    setUcLabelPositionsById,
    setSeqPositionsById,
    savedPositions,
    savedRelationPositions,
    savedUcPositions,
    savedUcLabelPositions,
    savedSeqPositions,
    setLayoutFeedback,
    setLoading,
    setError,
    setTab,
  })

  const buildDraftSnapshot = useCallback((): WorkbenchDraftSnapshot => ({
    version: WORKBENCH_DRAFT_VERSION,
    updatedAt: Date.now(),
    diagramKind,
    er: {
      spec,
      describe: describeByKind.er,
      sourceText: sourceByKind.er,
      positionsById,
      relationPositionsById,
      attributePositionsById,
    },
    usecase: {
      spec: ucSpec,
      describe: describeByKind.usecase,
      sourceText: sourceByKind.usecase,
      positionsById: ucPositionsById,
      labelPositionsById: ucLabelPositionsById,
    },
    sequence: {
      spec: seqSpec,
      describe: describeByKind.sequence,
      sourceText: sourceByKind.sequence,
      positionsById: seqPositionsById,
    },
    renderStyle,
    format,
    ratio,
  }), [
    diagramKind,
    sourceByKind,
    spec,
    describeByKind,
    positionsById,
    relationPositionsById,
    attributePositionsById,
    ucSpec,
    ucPositionsById,
    ucLabelPositionsById,
    seqSpec,
    seqPositionsById,
    renderStyle,
    format,
    ratio,
  ])

  const relayoutFromSnapshot = useCallback(async (snapshot: WorkbenchDraftSnapshot) => {
    if (!token) return false
    if (snapshot.diagramKind === 'sequence') {
      if (isEmptySeqSpec(snapshot.sequence.spec)) return false
      if (validateSequenceSpec(snapshot.sequence.spec).some((issue) => issue.level === 'error')) return false
      const positions = positionsByName(snapshot.sequence.spec.participants, snapshot.sequence.positionsById)
      return renderSequenceDraft(snapshot.sequence.spec, positions, undefined, snapshot)
    }
    if (snapshot.diagramKind === 'usecase') {
      if (isEmptyUcSpec(snapshot.usecase.spec)) return false
      if (validateUseCaseSpec(snapshot.usecase.spec).some((issue) => issue.level === 'error')) return false
      const nodes = [
        ...snapshot.usecase.spec.actors,
        ...snapshot.usecase.spec.useCases,
      ]
      const positions = positionsByName(nodes, snapshot.usecase.positionsById)
      const labels = snapshot.usecase.spec.dependencies.map(
        ({ id }) => snapshot.usecase.labelPositionsById?.[id] ?? null,
      )
      return renderUseCaseDraft(snapshot.usecase.spec, positions, undefined, labels, snapshot)
    }
    if (isEmptyErSpec(snapshot.er.spec)) return false
    if (validateSpec(snapshot.er.spec).some((issue) => issue.level === 'error')) return false
    const positions = positionsByName(snapshot.er.spec.entities, snapshot.er.positionsById)
    const relationPositions = snapshot.er.spec.relations.map(
      ({ id }) => snapshot.er.relationPositionsById?.[id] ?? null,
    )
    return renderDraft(snapshot.er.spec, positions, undefined, relationPositions, attributePoints(snapshot.er.spec, snapshot.er.attributePositionsById), snapshot)
  }, [renderDraft, renderUseCaseDraft, renderSequenceDraft, token])

  const writeWorkbenchDraftFields = useCallback((
    snapshot: WorkbenchDraftSnapshot,
    mode: 'hydrate' | 'blank',
  ) => {
    if (mode === 'hydrate') setDiagramKind(snapshot.diagramKind)
    setSpec(snapshot.er.spec)
    setUcSpec(snapshot.usecase.spec)
    setSeqSpec(snapshot.sequence.spec)
    setSourceByKind({
      er: mode === 'hydrate' ? (snapshot.er.sourceText ?? '') : '',
      usecase: mode === 'hydrate' ? (snapshot.usecase.sourceText ?? '') : '',
      sequence: mode === 'hydrate' ? (snapshot.sequence.sourceText ?? '') : '',
    })
    descriptionVersion.current += 1
    setDescribeByKind({
      er: mode === 'hydrate' ? snapshot.er.describe : '',
      usecase: mode === 'hydrate' ? snapshot.usecase.describe : '',
      sequence: mode === 'hydrate' ? snapshot.sequence.describe : '',
    })
    setPositionsById(mode === 'hydrate' ? snapshot.er.positionsById : undefined)
    setRelationPositionsById(mode === 'hydrate' ? snapshot.er.relationPositionsById : undefined)
    setAttributePositionsById(mode === 'hydrate' ? snapshot.er.attributePositionsById : undefined)
    setUcPositionsById(mode === 'hydrate' ? snapshot.usecase.positionsById : undefined)
    setUcLabelPositionsById(mode === 'hydrate' ? snapshot.usecase.labelPositionsById : undefined)
    setSeqPositionsById(mode === 'hydrate' ? snapshot.sequence.positionsById : undefined)
    if (mode === 'hydrate') {
      setRenderStyle(snapshot.renderStyle)
      setFormat(snapshot.format)
      setRatio(snapshot.ratio)
      setTab('overview')
      setManualOpenByKind({
        er: !isEmptyErSpec(snapshot.er.spec),
        usecase: !isEmptyUcSpec(snapshot.usecase.spec),
        sequence: !isEmptySeqSpec(snapshot.sequence.spec),
      })
      lastGeneratedSpec.current = snapshot.er.spec
      lastGeneratedUcSpec.current = snapshot.usecase.spec
      lastGeneratedSeqSpec.current = snapshot.sequence.spec
    } else {
      setManualOpenByKind(emptyKindRecord(false))
      lastGeneratedSpec.current = null
      lastGeneratedUcSpec.current = null
      lastGeneratedSeqSpec.current = null
    }
    // hydrate / blank 都要丢掉上一份预览，避免换账号后比例重排画出旧图
    originalByKind.current = emptyKindRecord(null)
    setResultByKind(emptyKindRecord(null))
    setAcceptances({})
    setLayoutFeedback({})
    setLocatedId(undefined)
    setUcReview(null)
    setError(null)
  }, [])

  const applyHydratedSnapshot = useCallback((snapshot: WorkbenchDraftSnapshot) => {
    writeWorkbenchDraftFields(snapshot, 'hydrate')
  }, [writeWorkbenchDraftFields])

  const resetBlankDraft = useCallback(() => {
    writeWorkbenchDraftFields(emptyWorkbenchSnapshot(diagramKind), 'blank')
  }, [diagramKind, writeWorkbenchDraftFields])

  const { draftHint, draftHydrated, handleClearLocalDraft } = useWorkbenchDraft({
    username,
    token,
    active,
    buildSnapshot: buildDraftSnapshot,
    relayoutFromSnapshot,
    applyHydratedSnapshot,
    resetBlankDraft,
    copy,
    setNotice,
    erRenderedAt: resultByKind.er?.renderedAt,
    ucRenderedAt: resultByKind.usecase?.renderedAt,
    seqRenderedAt: resultByKind.sequence?.renderedAt,
  })

  const assistantDraft = useMemo<AssistantDraft>(() => {
    if (isSequence) return {
      diagramKind: 'sequence', sequenceSpec: seqSpec, issues: seqIssues, sourceText: sourceByKind.sequence,
      sequenceCount: seqSpec.participants.length, onLocate: locateSpec, applyRename, draftHydrated,
    }
    if (isUseCase) return {
      diagramKind: 'usecase', useCaseSpec: ucSpec, issues: ucIssues, sourceText: sourceByKind.usecase,
      useCaseCount: ucSpec.useCases.length, onLocate: locateSpec, applyRename, draftHydrated,
    }
    return { diagramKind: 'er', spec, issues: erIssues, sourceText: sourceByKind.er, onLocate: locateSpec, applyCardinality, applyRename, draftHydrated }
  }, [isSequence, isUseCase, spec, ucSpec, seqSpec, sourceByKind, erIssues, ucIssues, seqIssues, locateSpec, applyCardinality, applyRename, draftHydrated])

  useLayoutEffect(() => { onAssistantDraft(assistantDraft) }, [assistantDraft, onAssistantDraft])

  const changeDiagramKind = (kind: DiagramKind) => {
    if (kind === diagramKind) return
    setDiagramKind(kind)
    setError(null)
    setNotice(null)
    setLocatedId(undefined)
    setDescribeErrorByKind((current) => (
      current[kind] == null ? current : { ...current, [kind]: null }
    ))
  }

  const handledSelectedKind = useRef<number>()
  useEffect(() => {
    if (!selectedKind || handledSelectedKind.current === selectedKind.nonce) return
    handledSelectedKind.current = selectedKind.nonce
    changeDiagramKind(selectedKind.kind)
  }, [selectedKind])

  const {
    handleGenerate,
    handleLoadSample,
    loadErSample,
    loadUseCaseSample,
    loadSequenceSample,
    stopGeneration,
  } = useWorkbenchGenerate({
    diagramKind,
    isSequence,
    isUseCase,
    token,
    onLogin,
    copy,
    busy,
    descriptionVersion,
    render: { renderDraft, renderUseCaseDraft, renderSequenceDraft },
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
  })

  // 失败提示在编辑区顶部，用户可能正看着下方的预览，自动滚回顶部让整条提示可见
  useEffect(() => {
    if (!error) return
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }, [error])

  const dismissError = () => setError(null)

  const channelHintLabel = activeChannel
    ? (activeChannel.ready
        ? t.channelHintReady(activeChannel.name)
        : t.channelHintWarn(activeChannel.name))
    : t.channelHintIdle

  const loggedIn = !!token

  const changeDescribe = (value: string) => {
    descriptionVersion.current += 1
    setDescribeByKind((current) => ({ ...current, [diagramKind]: value }))
    setDescribeErrorByKind((current) => (
      current[diagramKind] == null ? current : { ...current, [diagramKind]: null }
    ))
  }

  const {
    replaceEntity,
    replaceRelation,
    replaceActor,
    replaceUseCase,
    replaceUseCaseLink,
    addActor,
    removeActor,
    addUseCaseItem,
    removeUseCaseItem,
    addUseCaseLinkItem,
    removeUseCaseLinkItem,
    replaceUseCaseDep,
    addUseCaseDepItem,
    removeUseCaseDepItem,
    addEntity,
    removeEntity,
    addRelation,
    removeRelation,
    replaceSeqParticipant,
    replaceSeqMessage,
    addSeqParticipant,
    removeSeqParticipant,
    addSeqMessage,
    removeSeqMessage,
    moveSeqMessage,
  } = useWorkbenchSpecEditors({
    spec,
    setSpec,
    ucSpec,
    setUcSpec,
    seqSpec,
    setSeqSpec,
    setUcPositionsById,
    copy,
    busy,
  })

  const loadErSampleRef = useRef(loadErSample)
  loadErSampleRef.current = loadErSample
  const loadUseCaseSampleRef = useRef(loadUseCaseSample)
  loadUseCaseSampleRef.current = loadUseCaseSample
  const loadSequenceSampleRef = useRef(loadSequenceSample)
  loadSequenceSampleRef.current = loadSequenceSample

  // 欢迎页：聚焦描述框 / 预填描述 / 载入样例（只认 nonce，换账号重挂载不会重放旧指令）
  const handledCommand = useRef<number>()
  useEffect(() => {
    if (!command || handledCommand.current === command.nonce) return
    handledCommand.current = command.nonce
    if (command.type === 'sample') {
      void loadErSampleRef.current()
      return
    }
    if (command.type === 'usecase-sample') {
      void loadUseCaseSampleRef.current()
      return
    }
    if (command.type === 'sequence-sample') {
      void loadSequenceSampleRef.current()
      return
    }
    if (command.type === 'describe') {
      const kind = command.diagramKind ?? 'er'
      descriptionVersion.current += 1
      setDiagramKind(kind)
      setDescribeByKind((current) => ({ ...current, [kind]: command.text ?? '' }))
      setDescribeErrorByKind((current) => ({ ...current, [kind]: null }))
    }
    if (command.type === 'adopt-compare' && command.adopt) {
      const adopted = command.adopt
      for (const kind of ['er', 'sequence', 'usecase'] as const) {
        if (!adopted[kind]) continue
        setAcceptances(prev => ({ ...prev, [kind]: undefined }))
        setLayoutFeedback(prev => ({ ...prev, [kind]: undefined }))
        setDescribeErrorByKind(prev => ({ ...prev, [kind]: null }))
      }
      descriptionVersion.current += 1
      setDescribeByKind((current) => ({
        er: adopted.er && adopted.describe.er != null ? adopted.describe.er : current.er,
        usecase: adopted.usecase && adopted.describe.usecase != null ? adopted.describe.usecase : current.usecase,
        sequence: adopted.sequence && adopted.describe.sequence != null ? adopted.describe.sequence : current.sequence,
      }))
      setSourceByKind((current) => ({
        er: adopted.er && adopted.describe.er != null ? adopted.describe.er : current.er,
        usecase: adopted.usecase && adopted.describe.usecase != null ? adopted.describe.usecase : current.usecase,
        sequence: adopted.sequence && adopted.describe.sequence != null ? adopted.describe.sequence : current.sequence,
      }))
      if (adopted.er) {
        setSpec(adopted.er.spec)
        lastGeneratedSpec.current = adopted.er.spec
        setPositionsById(adopted.manual?.er?.nodes)
        setRelationPositionsById(adopted.manual?.er?.relations)
        setAttributePositionsById(adopted.manual?.er?.attributes)
        originalByKind.current.er = adopted.er.result
        setResultByKind((current) => ({ ...current, er: adopted.er!.result }))
      }
      if (adopted.usecase) {
        setUcSpec(adopted.usecase.spec)
        lastGeneratedUcSpec.current = adopted.usecase.spec
        setUcPositionsById(adopted.manual?.usecase?.nodes)
        setUcLabelPositionsById(adopted.manual?.usecase?.relations)
        setUcReview(null)
        originalByKind.current.usecase = adopted.usecase.result
        setResultByKind((current) => ({ ...current, usecase: adopted.usecase!.result }))
      }
      if (adopted.sequence) {
        setSeqSpec(adopted.sequence.spec)
        lastGeneratedSeqSpec.current = adopted.sequence.spec
        setSeqPositionsById(adopted.manual?.sequence?.nodes)
        originalByKind.current.sequence = adopted.sequence.result
        setResultByKind((current) => ({ ...current, sequence: adopted.sequence!.result }))
      }
      setManualOpenByKind((current) => ({
        er: adopted.er ? true : current.er,
        usecase: adopted.usecase ? true : current.usecase,
        sequence: adopted.sequence ? true : current.sequence,
      }))
      setError(null)
      setNotice(null)
      setTab('overview')
      return
    }
    const timer = window.setTimeout(() => {
      const input = document.querySelector<HTMLTextAreaElement>('[data-testid="describe-input"]')
      if (!input) return
      input.focus({ preventScroll: true })
      input.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [command])

  const {
    handleFileChange,
    handleImportClick,
    handleExport,
    handleDownload,
    handleDownloadAll,
    handleVectorExport,
  } = useWorkbenchFileIo({
    diagramKind,
    isSequence,
    isUseCase,
    token,
    onLogin,
    copy,
    busy,
    render: { renderDraft, renderUseCaseDraft, renderSequenceDraft },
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
    activeSavedPositions: !!activeSavedPositions,
    activeResult,
    stale,
    tab,
    ratio,
    renderStyle,
  })

  return (
    <div className="app">
      <WorkbenchTopbar
        onOpenCompare={onOpenCompare}
        onFlow={onFlow}
        onDiagramKindChange={changeDiagramKind}
        diagramKind={diagramKind}
        generating={generating}
        onStopGeneration={stopGeneration}
        loading={loading}
        emptyDraft={emptyDraft}
        blocked={blocked}
        renderLabel={renderLabel}
        activeChannel={activeChannel}
        username={username}
        fileInput={fileInput}
        onHome={onHome}
        onFileChange={handleFileChange}
        onRender={renderCurrent}
        onOpenApiPlatform={onOpenApiPlatform}
        onUsage={onUsage}
        onLogin={onLogin}
        onPapers={onPapers}
      />

      <main className="workspace">
        <WorkbenchMessages
          error={error}
          notice={notice}
          errors={errors}
          warnings={warnings}
          isUseCase={isUseCase}
          activeAcceptance={activeAcceptance}
          acceptanceCurrent={acceptanceCurrent}
          latestQuality={latestQuality}
          activeResult={activeResult}
          loading={loading}
          generating={generating}
          token={token}
          reviewWorkbench={assistantDraft}
          channelHintLabel={channelHintLabel}
          activeChannel={activeChannel}
          onLocate={locateSpec}
          onReview={onReview}
          onDismissError={dismissError}
          onDismissNotice={() => setNotice(null)}
          onOpenApiPlatform={onOpenApiPlatform}
          onLogin={onLogin}
        />

        <div className="columns">
          <WorkbenchEditorPanel
            isUseCase={isUseCase}
            isSequence={isSequence}
            diagramKind={diagramKind}
            emptyDraft={emptyDraft}
            activeManualOpen={activeManualOpen}
            spec={spec}
            ucSpec={ucSpec}
            seqSpec={seqSpec}
            describeByKind={describeByKind}
            describeErrorByKind={describeErrorByKind}
            generating={generating}
            loading={loading}
            ratio={ratio}
            loggedIn={loggedIn}
            username={username}
            draftHint={draftHint}
            locatedId={locatedId}
            token={token}
            errorsCount={errors.length}
            ucReview={ucReview}
            activeChannel={activeChannel}
            onImportClick={() => {
              void handleImportClick(() => fileInput.current?.click())
            }}
            onExport={handleExport}
            onClearLocalDraft={handleClearLocalDraft}
            onLocate={locateSpec}
            onDescribeChange={changeDescribe}
            onGenerate={() => void handleGenerate()}
            onRatioChange={setRatio}
            onOpenChannel={onOpenApiPlatform}
            onLoadSample={() => void handleLoadSample()}
            onLogin={onLogin}
            onOpenManual={() => setManualOpenByKind((current) => ({ ...current, [diagramKind]: true }))}
            onUseCaseReview={() => {
              if (!token || !ucReview) return
              attachUseCaseReview(
                ucReview.text,
                ucSpec,
                requestUseCaseReview(ucReview.text, ucSpec, token, copy.current.reviewUnavailable),
              )
            }}
            onErTitleChange={(title) => setSpec((current) => ({ ...current, title }))}
            onEntityChange={replaceEntity}
            onEntityRemove={removeEntity}
            onEntityAdd={addEntity}
            onRelationChange={replaceRelation}
            onRelationRemove={removeRelation}
            onRelationAdd={addRelation}
            onUcTitleChange={(title) => setUcSpec((current) => ({ ...current, title }))}
            onUcSystemChange={(system) => setUcSpec((current) => ({ ...current, system }))}
            onActorChange={replaceActor}
            onActorRemove={removeActor}
            onActorAdd={addActor}
            onUseCaseChange={replaceUseCase}
            onUseCaseRemove={removeUseCaseItem}
            onUseCaseAdd={addUseCaseItem}
            onLinkChange={replaceUseCaseLink}
            onLinkRemove={removeUseCaseLinkItem}
            onLinkAdd={addUseCaseLinkItem}
            onDepChange={replaceUseCaseDep}
            onDepRemove={removeUseCaseDepItem}
            onDepAdd={addUseCaseDepItem}
            onSeqTitleChange={(title) => setSeqSpec((current) => ({ ...current, title }))}
            onSeqParticipantChange={replaceSeqParticipant}
            onSeqParticipantRemove={removeSeqParticipant}
            onSeqParticipantAdd={addSeqParticipant}
            onSeqMessageChange={replaceSeqMessage}
            onSeqMessageRemove={removeSeqMessage}
            onSeqMessageMove={moveSeqMessage}
            onSeqMessageAdd={addSeqMessage}
          />

          <PreviewPanel
            result={activeResult}
            loading={loading}
            generating={generating}
            emptyDraft={emptyDraft}
            stale={stale}
            blocked={blocked}
            tab={tab}
            onTabChange={setTab}
            onRender={renderCurrent}
            onResetLayout={() => void resetLayout()}
            onMoveEntity={moveEntity}
            onMoveRelation={moveRelation}
            formatOnly={formatOnly}
            hasSavedLayout={!!activeSavedPositions}
            renderLabel={renderLabel}
            renderStyle={renderStyle}
            fontOptions={fontOptions}
            onStyleChange={setRenderStyle}
            stylePending={stylePending}
            format={format}
            onFormatChange={setFormat}
            ratio={ratio}
            ratioPending={ratioPending}
            onRatioChange={setRatio}
            onApplyRatio={() => void applyRatio()}
            onDownloadAll={handleDownloadAll}
            onVectorExport={(exportFormat, all) => void handleVectorExport(exportFormat, all)}
            onDownloadOne={handleDownload}
            onLoadSample={() => void handleLoadSample()}
            sampleLabel={isSequence ? t.loadSampleSeq : isUseCase ? t.loadSampleUc : t.loadSampleEr}
            loggedIn={loggedIn}
            onLogin={onLogin}
            diagramKind={diagramKind}
          />
        </div>
      </main>

    </div>
  )
}
