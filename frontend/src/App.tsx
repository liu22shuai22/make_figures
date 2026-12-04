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
  SAFE_FONT_FALLBACK,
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

interface AppProps {
  /** 欢迎页传来的一次性指令：聚焦描述框，或载入选课样例 */
  command?: WorkbenchCommand | null
  onHome: () => void
  onUsage: () => void
  onLogin: () => void
  /** 当前登录用户名；null 表示未登录。工作台不展示用户名，只在未登录时给出登录入口 */
  username: string | null
  token?: string
  onOpenApiPlatform: () => void
  onAssistantDraft: (draft: AssistantDraft) => void
  onReview: () => void
}

export default function App({ command, onHome, onUsage, onLogin, username, token, onOpenApiPlatform, onAssistantDraft, onReview }: AppProps) {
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
  const [fontOptions, setFontOptions] = useState<RenderFontOption[]>(SAFE_FONT_FALLBACK)
  const [ratio, setRatio] = useState<CanvasRatio>('auto')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<RenderResult | null>(null)
  const [ucResult, setUcResult] = useState<RenderResult | null>(null)
  const [seqResult, setSeqResult] = useState<RenderResult | null>(null)
  const [error, setError] = useState<WorkbenchError | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [tab, setTab] = useState('overview')
  const [locatedId, setLocatedId] = useState<string>()

  /** 自然语言生成（E-R / 用例 / 时序各自保留描述） */
  const [describe, setDescribe] = useState('')
  const [ucDescribe, setUcDescribe] = useState('')
  const [seqDescribe, setSeqDescribe] = useState('')
  const [erSource, setErSource] = useState('')
  const [ucSource, setUcSource] = useState('')
  const [seqSource, setSeqSource] = useState('')
  const [describeError, setDescribeError] = useState<string | null>(null)
  const [ucDescribeError, setUcDescribeError] = useState<string | null>(null)
  const [seqDescribeError, setSeqDescribeError] = useState<string | null>(null)
  const [generating, setGenerating] = useState(false)
  const [activeChannel, setActiveChannel] = useState<ProviderPublic | null>(null)
  /** 空草稿时默认收起手动编辑区，避免冷启动被实体/联系空壳占满 */
  const [manualOpen, setManualOpen] = useState(false)
  const [ucManualOpen, setUcManualOpen] = useState(false)
  const [seqManualOpen, setSeqManualOpen] = useState(false)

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
  // Render callbacks are published to the parent assistant. Keep their shared refs stable.
  const busy = useMemo(() => ({ generatingRef, submitting }), [generatingRef, submitting])
  const originalResult = useRef<RenderResult | null>(null)
  const originalUcResult = useRef<RenderResult | null>(null)
  const originalSeqResult = useRef<RenderResult | null>(null)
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
    setManualOpen(true)
    setUcManualOpen(true)
    setSeqManualOpen(true)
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
  const activeManualOpen = isSequence ? seqManualOpen : isUseCase ? ucManualOpen : manualOpen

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
  const activeResult = isSequence ? seqResult : isUseCase ? ucResult : result
  const activeAcceptance = acceptances[diagramKind]
  const latestQuality = layoutFeedback[diagramKind]
  const acceptanceCurrent = !isSequence && activeAcceptance && reportIsCurrent(activeAcceptance.report,
    isUseCase ? ucSpec : spec,
    diagramKind,
    isUseCase ? ucSource : erSource,
    token)
  const sameDraft = isSequence
    ? seqResult !== null && seqResult.signature === `${seqDraftSignature}|${seqResult.format}`
    : isUseCase
      ? ucResult !== null && ucResult.signature === `${ucDraftSignature}|${ucResult.format}`
      : result !== null && result.signature === `${draftSignature}|${result.format}`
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
    result,
    ucResult,
    seqResult,
    setResult,
    setUcResult,
    setSeqResult,
    originalResult,
    originalUcResult,
    originalSeqResult,
    currentSpec,
    currentUcSpec,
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

  useLayoutEffect(() => {
    // 时序图暂不接助手改图工具；结构检查走本地校验结果，避免伪装成 E-R
    if (isSequence) {
      onAssistantDraft({
        diagramKind: 'sequence',
        sourceText: seqSource,
        spec: EMPTY_SPEC,
        issues: seqIssues.map((issue) => ({
          level: issue.level,
          message: issue.message,
          targetId: issue.targetId,
        })),
        sequenceCount: seqSpec.participants.length,
        onLocate: locateSpec,
      })
      return
    }
    onAssistantDraft(isUseCase
      ? { diagramKind: 'usecase', spec: EMPTY_SPEC, useCaseSpec: ucSpec, issues: ucIssues,
          sourceText: ucSource, useCaseCount: ucSpec.useCases.length, onLocate: locateSpec, applyRename }
      : { diagramKind: 'er', sourceText: erSource, spec, issues: erIssues, onLocate: locateSpec, applyCardinality, applyRename })
  }, [isSequence, isUseCase, spec, ucSpec, seqSpec, erSource, ucSource, seqSource, erIssues, ucIssues, seqIssues, locateSpec, onAssistantDraft, applyCardinality, applyRename])

  const buildDraftSnapshot = useCallback((): WorkbenchDraftSnapshot => ({
    version: WORKBENCH_DRAFT_VERSION,
    updatedAt: Date.now(),
    diagramKind,
    er: {
      spec,
      describe,
      sourceText: erSource,
      positionsById,
      relationPositionsById,
      attributePositionsById,
    },
    usecase: {
      spec: ucSpec,
      describe: ucDescribe,
      sourceText: ucSource,
      positionsById: ucPositionsById,
      labelPositionsById: ucLabelPositionsById,
    },
    sequence: {
      spec: seqSpec,
      describe: seqDescribe,
      sourceText: seqSource,
      positionsById: seqPositionsById,
    },
    renderStyle,
    format,
    ratio,
  }), [
    diagramKind,
    erSource, ucSource, seqSource,
    spec,
    describe,
    positionsById,
    relationPositionsById,
    attributePositionsById,
    ucSpec,
    ucDescribe,
    ucPositionsById,
    ucLabelPositionsById,
    seqSpec,
    seqDescribe,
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

  const applyHydratedSnapshot = useCallback((snapshot: WorkbenchDraftSnapshot) => {
    setDiagramKind(snapshot.diagramKind)
    setSpec(snapshot.er.spec)
    setErSource(snapshot.er.sourceText ?? '')
    setDescribe(snapshot.er.describe)
    setPositionsById(snapshot.er.positionsById)
    setRelationPositionsById(snapshot.er.relationPositionsById)
    setAttributePositionsById(snapshot.er.attributePositionsById)
    setUcSpec(snapshot.usecase.spec)
    setUcSource(snapshot.usecase.sourceText ?? '')
    setUcDescribe(snapshot.usecase.describe)
    setUcPositionsById(snapshot.usecase.positionsById)
    setUcLabelPositionsById(snapshot.usecase.labelPositionsById)
    setSeqSpec(snapshot.sequence.spec)
    setSeqSource(snapshot.sequence.sourceText ?? '')
    setSeqDescribe(snapshot.sequence.describe)
    setSeqPositionsById(snapshot.sequence.positionsById)
    setRenderStyle(snapshot.renderStyle)
    setFormat(snapshot.format)
    setRatio(snapshot.ratio)
    setResult(null)
    setUcResult(null)
    setSeqResult(null)
    setUcReview(null)
    setError(null)
    setTab('overview')
    setManualOpen(!isEmptyErSpec(snapshot.er.spec))
    setUcManualOpen(!isEmptyUcSpec(snapshot.usecase.spec))
    setSeqManualOpen(!isEmptySeqSpec(snapshot.sequence.spec))
    lastGeneratedSpec.current = snapshot.er.spec
    lastGeneratedUcSpec.current = snapshot.usecase.spec
    lastGeneratedSeqSpec.current = snapshot.sequence.spec
  }, [])

  const resetBlankDraft = useCallback(() => {
    const blank = emptyWorkbenchSnapshot(diagramKind)
    setSpec(blank.er.spec)
    setErSource('')
    setDescribe('')
    setPositionsById(undefined)
    setRelationPositionsById(undefined)
    setAttributePositionsById(undefined)
    setUcSpec(blank.usecase.spec)
    setUcSource('')
    setUcDescribe('')
    setUcPositionsById(undefined)
    setUcLabelPositionsById(undefined)
    setSeqSpec(blank.sequence.spec)
    setSeqSource('')
    setSeqDescribe('')
    setSeqPositionsById(undefined)
    setResult(null)
    setUcResult(null)
    setSeqResult(null)
    setUcReview(null)
    setError(null)
    setManualOpen(false)
    setUcManualOpen(false)
    setSeqManualOpen(false)
    lastGeneratedSpec.current = null
    lastGeneratedUcSpec.current = null
    lastGeneratedSeqSpec.current = null
    originalResult.current = null
    originalUcResult.current = null
    originalSeqResult.current = null
  }, [diagramKind])

  const { draftHint, handleClearLocalDraft } = useWorkbenchDraft({
    username,
    token,
    buildSnapshot: buildDraftSnapshot,
    relayoutFromSnapshot,
    applyHydratedSnapshot,
    resetBlankDraft,
    copy,
    setNotice,
    erRenderedAt: result?.renderedAt,
    ucRenderedAt: ucResult?.renderedAt,
    seqRenderedAt: seqResult?.renderedAt,
  })

  const changeDiagramKind = (kind: DiagramKind) => {
    if (kind === diagramKind) return
    setDiagramKind(kind)
    setError(null)
    setNotice(null)
    setLocatedId(undefined)
    if (kind === 'sequence') setSeqDescribeError(null)
    else if (kind === 'usecase') setUcDescribeError(null)
    else setDescribeError(null)
  }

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
    if (isSequence) {
      setSeqDescribe(value)
      if (seqDescribeError) setSeqDescribeError(null)
      return
    }
    if (isUseCase) {
      setUcDescribe(value)
      if (ucDescribeError) setUcDescribeError(null)
      return
    }
    setDescribe(value)
    if (describeError) setDescribeError(null)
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

  // 欢迎页：聚焦描述框 / 预填描述 / 载入样例
  useEffect(() => {
    if (!command) return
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
      setDiagramKind(kind)
      if (kind === 'sequence') {
        setSeqDescribe(command.text ?? '')
        setSeqDescribeError(null)
      } else if (kind === 'usecase') {
        setUcDescribe(command.text ?? '')
        setUcDescribeError(null)
      } else {
        setDescribe(command.text ?? '')
        setDescribeError(null)
      }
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
    setErSource,
    setUcSource,
    setSeqSource,
    setUcReview,
    setPositionsById,
    setRelationPositionsById,
    setAttributePositionsById,
    setUcPositionsById,
    setUcLabelPositionsById,
    setSeqPositionsById,
    setUcManualOpen,
    setSeqManualOpen,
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
        onDiagramKindChange={changeDiagramKind}
        onFileChange={handleFileChange}
        onRender={renderCurrent}
        onOpenApiPlatform={onOpenApiPlatform}
        onUsage={onUsage}
        onLogin={onLogin}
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
          reviewWorkbench={{
            diagramKind,
            spec: isSequence ? EMPTY_SPEC : spec,
            useCaseSpec: ucSpec,
            issues: isSequence
              ? seqIssues.map((issue) => ({
                  level: issue.level,
                  message: issue.message,
                  targetId: issue.targetId,
                }))
              : isUseCase
                ? ucIssues
                : erIssues,
            sourceText: isSequence ? seqSource : isUseCase ? ucSource : erSource,
            sequenceCount: isSequence ? seqSpec.participants.length : undefined,
            onLocate: locateSpec,
          }}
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
            describe={describe}
            ucDescribe={ucDescribe}
            seqDescribe={seqDescribe}
            describeError={describeError}
            ucDescribeError={ucDescribeError}
            seqDescribeError={seqDescribeError}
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
            onImportClick={() => fileInput.current?.click()}
            onExport={handleExport}
            onClearLocalDraft={handleClearLocalDraft}
            onLocate={locateSpec}
            onDescribeChange={changeDescribe}
            onGenerate={() => void handleGenerate()}
            onRatioChange={setRatio}
            onOpenChannel={onOpenApiPlatform}
            onLoadSample={() => void handleLoadSample()}
            onLogin={onLogin}
            onOpenManual={() => (
              isSequence ? setSeqManualOpen(true) : isUseCase ? setUcManualOpen(true) : setManualOpen(true)
            )}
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
