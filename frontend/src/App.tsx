import type { EditDraft } from './assistantEdits'
import { reportIsCurrent, type SkillReport } from './assistantReview'
import { type Acceptance, type LayoutQuality } from './generationFeedback'
import { DEFAULT_RENDER_STYLE, type RenderStyle } from './types'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import PreviewPanel from './components/PreviewPanel'
import { DESCRIBE_LIMIT } from './components/DescribeBox'
import type { AssistantDraft } from './components/ModelAssistant'
import { reframeDiagrams } from './canvasRatio'
import WorkbenchEditorPanel from './components/WorkbenchEditorPanel'
import WorkbenchMessages from './components/WorkbenchMessages'
import WorkbenchTopbar from './components/WorkbenchTopbar'
import { useLocale } from './LocaleContext'
import {
  ApiError,
  fetchRenderFonts,
  SAFE_FONT_FALLBACK,
  generateSpec,
  generateSequenceSpec,
  generateUseCaseSpec,
  renderSpec,
  renderSequenceSpec,
  renderUseCaseSpec,
  type RenderFontOption,
} from './api'
import { type UseCaseReviewOutcome } from './components/UseCaseReviewPanel'
import { fetchProviders, type ProviderPublic } from './providersApi'
import { downloadDataUrl, downloadText, safeFileName } from './download'
import {
  WORKBENCH_DRAFT_VERSION,
  emptyWorkbenchSnapshot,
  isEmptyErSpec,
  isEmptySeqSpec,
  isEmptyUcSpec,
  type WorkbenchDraftSnapshot,
} from './workbenchDraft'
import { useWorkbenchDraft } from './hooks/useWorkbenchDraft'
import {
  newEntity,
  newRelation,
  parseSpec,
  positionsByName,
  signatureOf,
  attributePoints,
  toJsonSpec,
  uniqueName,
  validateSpec,
} from './spec'
import {
  EMPTY_SEQUENCE_SPEC,
  newSequenceMessage,
  newSequenceParticipant,
  parseSequenceSpec,
  reorderMessagesByY,
  signatureOfSequence,
  toSequenceJson,
  validateSequenceSpec,
} from './sequenceSpec'
import {
  EMPTY_USECASE_SPEC,
  detectDiagramKind,
  newActor,
  newUseCase,
  newUseCaseDep,
  newUseCaseLink,
  parseUseCaseSpec,
  signatureOfUseCase,
  toUseCaseJson,
  uniqueName as uniqueUseCaseName,
  validateUseCaseSpec,
} from './usecaseSpec'
import type {
  ActorDraft,
  CanvasRatio,
  DiagramKind,
  DiagramPositions,
  RelationPositions,
  EntityDraft,
  ImageFormat,
  RelationDraft,
  RenderResult,
  SequenceMessageDraft,
  SequenceParticipantDraft,
  SequenceParticipantKind,
  SequenceSpecDraft,
  SpecDraft,
  UseCaseDepDraft,
  UseCaseDraft,
  UseCaseLinkDraft,
  UseCaseSpecDraft,
  WorkbenchCommand,
} from './types'
import {
  EMPTY_SPEC,
  readSample,
  readSequenceSample,
  readUseCaseSample,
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
  const seqRenderGen = useRef(0)
  const generationController = useRef<AbortController | null>(null)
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

  const renderDraft = useCallback(async (
    snapshot: SpecDraft, positions?: DiagramPositions, commit?: () => boolean, relationPositions?: RelationPositions,
    attributePositions?: [number, number][][],
    options?: Pick<WorkbenchDraftSnapshot, 'format' | 'ratio' | 'renderStyle'> & { signal?: AbortSignal },
  ) => {
    if (submitting.current) return false
    if (!token) {
      setError({ title: copy.current.needLogin, detail: copy.current.needLoginRender, action: 'login' })
      return false
    }
    // 校验错误已由上方校验条展示，不再叠一条同义错误
    if (validateSpec(snapshot).some((issue) => issue.level === 'error')) return false
    const targetFormat = options?.format ?? format
    const targetRatio = options?.ratio ?? ratio
    const targetStyle = options?.renderStyle ?? renderStyle
    submitting.current = true
    setLoading(true)
    setError(null)
    setLayoutFeedback(current => ({ ...current, 'er': undefined }))
    try {
      const payload = toJsonSpec(snapshot, positions, relationPositions)
      if (positions && attributePositions) payload.attributePositions = attributePositions
      const response = await renderSpec(payload, targetFormat, targetRatio, token, targetStyle, options?.signal)
      options?.signal?.throwIfAborted()
      if (commit && !commit()) return false
      setLayoutFeedback(current => ({ ...current, 'er': response.layoutQuality }))
      const nextPositions = positions && Object.fromEntries(
        snapshot.entities.map(({ id, name }) => [id, positions[name.trim()]]),
      )
      setPositionsById((current) => current === positionsById ? nextPositions : current)
      const nextRelationPositions = positions && relationPositions?.some(Boolean)
        ? Object.fromEntries(snapshot.relations.flatMap(({ id }, index) => {
            const point = relationPositions[index]
            return point ? [[id, point]] : []
          }))
        : undefined
      setRelationPositionsById((current) => current === relationPositionsById ? nextRelationPositions : current)
      setAttributePositionsById(positions && attributePositions ? Object.fromEntries(
        snapshot.relations.flatMap((r, i) => r.attrs.map((a, j) => [a.id, attributePositions[i][j]])),
      ) : undefined)
      const nextResult: RenderResult = {
        style: { ...targetStyle },
        format: targetFormat,
        ratio: targetRatio,
        signature: `${signatureOf(snapshot, positions, relationPositions, attributePositions)}|${targetFormat}`,
        renderedAt: Date.now(),
        overview: response.overview,
        entities: response.entities,
        layout: response.layout,
      }
      originalResult.current = nextResult
      setResult(nextResult)
      setTab((previous) =>
        previous === 'overview' || response.entities.some((entry) => entry.entity === previous) ? previous : 'overview',
      )
      return true
    } catch (caught) {
      if (options?.signal?.aborted) return false
      setLayoutFeedback(current => ({ ...current, 'er': caught instanceof ApiError ? caught.layoutQuality : undefined }))
      // 失败时不动 result，上一次成功的预览继续留在右侧
      const detail = caught instanceof ApiError ? caught.message : ((caught as Error)?.message ?? copy.current.unknownError)
      const needLogin = caught instanceof ApiError && caught.status === 401
      setError({
        title: needLogin ? copy.current.needLogin : copy.current.layoutFailed,
        detail,
        action: needLogin ? 'login' : undefined,
        keptPreview: true,
      })
      return false
    } finally {
      submitting.current = false
      setLoading(false)
    }
  }, [renderStyle, format, positionsById, ratio, relationPositionsById, token])

  const applyCardinality = useCallback(async (source: SpecDraft, draft: SpecDraft) => {
    if (currentSpec.current !== source || generatingRef.current || submitting.current) return false
    return renderDraft(draft, savedPositions, () => {
      if (currentSpec.current !== source) return false
      setSpec(draft)
      return true
    }, savedRelationPositions)
  }, [renderDraft, savedPositions, savedRelationPositions])



  const handleRender = (positions?: DiagramPositions, relationPositions = savedRelationPositions) => {
    const attributes = positions && !stale ? result?.layout?.attributePositions?.map((points, index) => {
      const old = result.layout?.relations?.find(r => r.index === index)
      const next = relationPositions[index]
      const dx = old && next ? next[0] - old.x : 0
      const dy = old && next ? next[1] - old.y : 0
      return points.map(([x, y]): [number, number] => [x + dx, y + dy])
    }) : positions ? attributePoints(spec, attributePositionsById) : undefined
    if (!generatingRef.current) return renderDraft(spec, positions, undefined, positions ? relationPositions : undefined, attributes)
  }

  const layoutPositions = (): DiagramPositions => Object.fromEntries(
    result?.layout?.entities.map(({ entity, x, y }) => [entity, [x, y]]) ?? [],
  )

  const applyRatio = async () => {
    const source = isSequence
      ? originalSeqResult.current
      : isUseCase
        ? originalUcResult.current
        : originalResult.current
    if (!source || !ratioPending || submitting.current || generatingRef.current) return
    if (!isUseCase && !isSequence && !savedPositions) {
      await renderDraft(spec)
      return
    }
    submitting.current = true
    setLoading(true)
    setError(null)
    try {
      const next = await reframeDiagrams(source, ratio)
      if (isSequence) {
        originalSeqResult.current = next
        setSeqResult(next)
      } else if (isUseCase) setUcResult(next)
      else setResult(next)
    } catch (caught) {
      setError({
        title: copy.current.ratioFailed,
        detail: (caught as Error).message || copy.current.retryLater,
        keptPreview: true,
      })
    } finally {
      submitting.current = false
      setLoading(false)
    }
  }

  const renderUseCaseDraft = useCallback(async (
    snapshot: UseCaseSpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
    labelPositions?: RelationPositions,
    options?: Pick<WorkbenchDraftSnapshot, 'format' | 'ratio' | 'renderStyle'> & { signal?: AbortSignal },
  ) => {
    if (submitting.current) return false
    if (!token) {
      setError({ title: copy.current.needLogin, detail: copy.current.needLoginUcRender, action: 'login' })
      return false
    }
    if (validateUseCaseSpec(snapshot).some((issue) => issue.level === 'error')) return false
    const targetFormat = options?.format ?? format
    const targetRatio = options?.ratio ?? ratio
    const targetStyle = options?.renderStyle ?? renderStyle
    submitting.current = true
    setLoading(true)
    setError(null)
    setLayoutFeedback(current => ({ ...current, 'usecase': undefined }))
    try {
      const response = await renderUseCaseSpec(toUseCaseJson(snapshot, positions, labelPositions), targetFormat, targetRatio, token, targetStyle, options?.signal)
      options?.signal?.throwIfAborted()
      if (commit && !commit()) return false
      setLayoutFeedback(current => ({ ...current, 'usecase': response.layoutQuality }))
      const nodes = [
        ...snapshot.actors.map(({ id, name }) => ({ id, name })),
        ...snapshot.useCases.map(({ id, name }) => ({ id, name })),
      ]
      const nextPositions = positions && Object.fromEntries(
        nodes.map(({ id, name }) => [id, positions[name.trim()]]),
      )
      setUcPositionsById((current) => (current === ucPositionsById ? nextPositions : current))
      const nextLabels = labelPositions?.some(Boolean)
        ? Object.fromEntries(snapshot.dependencies.flatMap(({ id }, index) => {
            const point = labelPositions[index]
            return point ? [[id, point]] : []
          }))
        : undefined
      setUcLabelPositionsById((current) => current === ucLabelPositionsById ? nextLabels : current)
      const nextResult: RenderResult = {
        style: { ...targetStyle },
        format: targetFormat,
        ratio: targetRatio,
        signature: `${signatureOfUseCase(snapshot, positions, labelPositions)}|${targetFormat}`,
        renderedAt: Date.now(),
        overview: response.overview,
        entities: response.entities,
        layout: response.layout,
      }
      originalUcResult.current = nextResult
      setUcResult(nextResult)
      setTab('overview')
      return true
    } catch (caught) {
      if (options?.signal?.aborted) return false
      setLayoutFeedback(current => ({ ...current, 'usecase': caught instanceof ApiError ? caught.layoutQuality : undefined }))
      const detail = caught instanceof ApiError ? caught.message : ((caught as Error)?.message ?? copy.current.unknownError)
      const needLogin = caught instanceof ApiError && caught.status === 401
      setError({
        title: needLogin ? copy.current.needLogin : copy.current.ucLayoutFailed,
        detail,
        action: needLogin ? 'login' : undefined,
        keptPreview: true,
      })
      return false
    } finally {
      submitting.current = false
      setLoading(false)
    }
  }, [renderStyle, format, ratio, token, ucPositionsById, ucLabelPositionsById])

  const renderSequenceDraft = useCallback(async (
    snapshot: SequenceSpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
    options?: Pick<WorkbenchDraftSnapshot, 'format' | 'ratio' | 'renderStyle'> & { signal?: AbortSignal },
  ) => {
    if (submitting.current) return false
    if (!token) {
      setError({ title: copy.current.needLogin, detail: copy.current.needLoginSeqRender, action: 'login' })
      return false
    }
    if (validateSequenceSpec(snapshot).some((issue) => issue.level === 'error')) return false
    const targetFormat = options?.format ?? format
    const targetRatio = options?.ratio ?? ratio
    const targetStyle = options?.renderStyle ?? renderStyle
    const renderGen = ++seqRenderGen.current
    submitting.current = true
    setLoading(true)
    setError(null)
    setLayoutFeedback((current) => ({ ...current, sequence: undefined }))
    try {
      const response = await renderSequenceSpec(
        toSequenceJson(snapshot, positions),
        targetFormat,
        targetRatio,
        token,
        targetStyle,
        options?.signal,
      )
      options?.signal?.throwIfAborted()
      if (commit && !commit()) return false
      if (renderGen !== seqRenderGen.current) return false
      setLayoutFeedback((current) => ({ ...current, sequence: response.layoutQuality }))
      const nextPositions = positions && Object.fromEntries(
        snapshot.participants.map(({ id, name }) => [id, positions[name.trim()]]),
      )
      setSeqPositionsById(nextPositions)
      const nextResult: RenderResult = {
        style: { ...targetStyle },
        format: targetFormat,
        ratio: targetRatio,
        signature: `${signatureOfSequence(snapshot, positions)}|${targetFormat}`,
        renderedAt: Date.now(),
        overview: response.overview,
        entities: response.entities,
        layout: response.layout,
      }
      originalSeqResult.current = nextResult
      setSeqResult(nextResult)
      setTab('overview')
      return true
    } catch (caught) {
      if (options?.signal?.aborted || renderGen !== seqRenderGen.current) return false
      setLayoutFeedback((current) => ({
        ...current,
        sequence: caught instanceof ApiError ? caught.layoutQuality : undefined,
      }))
      const detail = caught instanceof ApiError ? caught.message : ((caught as Error)?.message ?? copy.current.unknownError)
      const needLogin = caught instanceof ApiError && caught.status === 401
      setError({
        title: needLogin ? copy.current.needLogin : copy.current.seqLayoutFailed,
        detail,
        action: needLogin ? 'login' : undefined,
        keptPreview: true,
      })
      return false
    } finally {
      if (renderGen === seqRenderGen.current) {
        submitting.current = false
        setLoading(false)
      }
    }
  }, [renderStyle, format, ratio, token])

  const activeKind = useRef(isUseCase)
  useLayoutEffect(() => { activeKind.current = isUseCase }, [isUseCase])
  const applyRename = useCallback(async (source: EditDraft, draft: EditDraft, kind: 'er' | 'usecase') => {
    if (generatingRef.current || submitting.current || activeKind.current !== (kind === 'usecase')) return false
    if (kind === 'usecase' && 'actors' in source && 'actors' in draft) {
      if (currentUcSpec.current !== source) return false
      const oldNodes = [...source.actors, ...source.useCases]
      const sameNodes = oldNodes.length === draft.actors.length + draft.useCases.length && [...draft.actors, ...draft.useCases].every(node => oldNodes.some(old => old.id === node.id))
      const points = sameNodes && savedUcPositions ? Object.fromEntries([...draft.actors, ...draft.useCases].map(node => {
        const old = oldNodes.find(item => item.id === node.id)!
        return [node.name, savedUcPositions[old.name]]
      })) : undefined
      return renderUseCaseDraft(draft, points, () => {
        if (!activeKind.current || currentUcSpec.current !== source) return false
        setUcSpec(draft)
        return true
      }, sameNodes ? savedUcLabelPositions : undefined)
    }
    if (kind === 'er' && 'entities' in source && 'entities' in draft) {
      if (currentSpec.current !== source) return false
      const points = savedPositions && Object.fromEntries(draft.entities.map(node => {
        const old = source.entities.find(item => item.id === node.id)!
        return [node.name, savedPositions[old.name]]
      }))
      return renderDraft(draft, points, () => {
        if (activeKind.current || currentSpec.current !== source) return false
        setSpec(draft)
        return true
      }, savedRelationPositions)
    }
    return false
  }, [renderDraft, renderUseCaseDraft, savedPositions, savedRelationPositions, savedUcPositions, savedUcLabelPositions])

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

  const renderCurrent = () => {
    if (ratioOnly) void applyRatio()
    else if (isSequence) void renderSequenceDraft(seqSpec, savedSeqPositions)
    else if (isUseCase) void renderUseCaseDraft(ucSpec, savedUcPositions, undefined, savedUcLabelPositions)
    else void handleRender(savedPositions)
  }
  const resetLayout = async () => {
    if (isSequence) {
      setSeqPositionsById(undefined)
      if (await renderSequenceDraft(seqSpec)) setTab('overview')
      return
    }
    if (isUseCase) {
      if (await renderUseCaseDraft(ucSpec)) setTab('overview')
      return
    }
    if (await handleRender()) setTab('overview')
  }

  const layoutUcPositions = (): DiagramPositions => Object.fromEntries(
    ucResult?.layout?.entities.map(({ entity, x, y }) => [entity, [x, y]]) ?? [],
  )

  const layoutSeqPositions = (): DiagramPositions => Object.fromEntries(
    seqResult?.layout?.entities.map(({ entity, x, y }) => [entity, [x, y]]) ?? [],
  )

  const moveEntity = (entity: string, x: number, y: number) => {
    if (isSequence) {
      if (stale || !seqResult?.layout) return
      const positions = layoutSeqPositions()
      positions[entity] = [x, y]
      void renderSequenceDraft(seqSpec, positions)
      return
    }
    if (isUseCase) {
      if (stale || !ucResult?.layout) return
      const positions = layoutUcPositions()
      positions[entity] = [x, y]
      void renderUseCaseDraft(ucSpec, positions, undefined, savedUcLabelPositions)
      return
    }
    if (stale || !result?.layout) return
    const positions = layoutPositions()
    positions[entity] = [x, y]
    const pins = [...savedRelationPositions]
    for (const relation of result.layout.relations ?? []) {
      if (spec.relations[relation.index]) pins[relation.index] = [relation.x, relation.y]
    }
    void handleRender(positions, pins)
  }

  const moveRelation = (index: number, x: number, y: number) => {
    if (stale) return
    if (isSequence) {
      const handles = seqResult?.layout?.messages
      if (!handles?.length || !seqSpec.messages[index]) return
      const nextMessages = reorderMessagesByY(
        seqSpec.messages,
        handles.map((handle) => ({ index: handle.index, y: handle.y })),
        index,
        y,
      )
      if (!nextMessages) return
      const nextSpec = { ...seqSpec, messages: nextMessages }
      setSeqSpec(nextSpec)
      void renderSequenceDraft(nextSpec, savedSeqPositions)
      return
    }
    if (isUseCase) {
      if (!ucResult?.layout?.dependencyLabels?.some((label) => label.index === index)) return
      const pins = [...savedUcLabelPositions]
      pins[index] = [x, y]
      void renderUseCaseDraft(ucSpec, savedUcPositions, undefined, pins)
      return
    }
    if (!result?.layout || !spec.relations[index]) return
    const pins = [...savedRelationPositions]
    for (const relation of result.layout.relations ?? []) {
      if (spec.relations[relation.index]) pins[relation.index] = [relation.x, relation.y]
    }
    pins[index] = [x, y]
    void handleRender(layoutPositions(), pins)
  }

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

  /** 新图成功后一起更新草稿和预览。首次出图失败时仍可编辑已生成的规格。 */
  const handleGenerate = useCallback(async () => {
    if (generatingRef.current || submitting.current) return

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
      generatingRef.current = true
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
          setError({ title: copy.current.modelSpecBad, detail: acceptance.findings.map(f => f.message).join('；'), keptPreview: true })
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
                run: () =>
                  document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
              }
            : needsRestore ? {
                label: copy.current.loadGenerated,
                run: () => {
                  if (submitting.current || generatingRef.current || !window.confirm(copy.current.confirmLoadGenerated)) return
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
        generatingRef.current = false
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
      generatingRef.current = true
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
          setError({ title: copy.current.modelSpecBad, detail: acceptance.findings.map(f => f.message).join('；'), keptPreview: true })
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
                run: () =>
                  document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
              }
            : needsRestore ? {
                label: copy.current.loadGenerated,
                run: () => {
                  if (submitting.current || generatingRef.current || !window.confirm(copy.current.confirmLoadGenerated)) return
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
        generatingRef.current = false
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
    generatingRef.current = true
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
        setError({ title: copy.current.modelSpecBad, detail: acceptance.findings.map(f => f.message).join('；'), keptPreview: true })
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
              run: () => document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
            }
          : needsRestore ? {
              label: copy.current.loadGenerated,
              run: () => {
                if (submitting.current || generatingRef.current || !window.confirm(copy.current.confirmLoadGenerated)) return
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
      generatingRef.current = false
      setGenerating(false)
    }
  }, [
    diagramKind,
    ucDescribe,
    seqDescribe,
    describe,
    spec,
    ucSpec,
    seqSpec,
    emptyDraft,
    emptyUcDraft,
    emptySeqDraft,
    savedPositions,
    renderDraft,
    renderUseCaseDraft,
    renderSequenceDraft,
    token, format, ratio, renderStyle,
  ])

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

  const replaceEntity = (next: EntityDraft) =>
    setSpec((current) => ({
      ...current,
      entities: current.entities.map((entity) => (entity.id === next.id ? next : entity)),
    }))

  const replaceRelation = (next: RelationDraft) =>
    setSpec((current) => ({
      ...current,
      relations: current.relations.map((relation) => (relation.id === next.id ? next : relation)),
    }))

  const replaceActor = (next: ActorDraft) =>
    setUcSpec((current) => ({
      ...current,
      actors: current.actors.map((actor) => (actor.id === next.id ? next : actor)),
    }))

  const replaceUseCase = (next: UseCaseDraft) =>
    setUcSpec((current) => ({
      ...current,
      useCases: current.useCases.map((item) => (item.id === next.id ? next : item)),
    }))

  const replaceUseCaseLink = (next: UseCaseLinkDraft) =>
    setUcSpec((current) => ({
      ...current,
      links: current.links.map((link) => (link.id === next.id ? next : link)),
    }))

  const addActor = () =>
    setUcSpec((current) => ({
      ...current,
      actors: [
        ...current.actors,
        newActor(uniqueUseCaseName(copy.current.actorDefault, current.actors.map((actor) => actor.name))),
      ],
    }))

  const removeActor = (target: ActorDraft) => {
    if (generatingRef.current || submitting.current) return
    const linkCount = ucSpec.links.filter((link) => link.actorId === target.id).length
    if (linkCount > 0) {
      const confirmed = window.confirm(
        copy.current.confirmDelActor(target.name || copy.current.unnamed, linkCount),
      )
      if (!confirmed) return
    }
    setUcSpec((current) => ({
      ...current,
      actors: current.actors.filter((actor) => actor.id !== target.id),
      links: current.links.filter((link) => link.actorId !== target.id),
    }))
    setUcPositionsById(undefined)
  }

  const addUseCaseItem = () =>
    setUcSpec((current) => ({
      ...current,
      useCases: [
        ...current.useCases,
        newUseCase(uniqueUseCaseName(copy.current.useCaseDefault, current.useCases.map((item) => item.name))),
      ],
    }))

  const removeUseCaseItem = (target: UseCaseDraft) => {
    if (generatingRef.current || submitting.current) return
    const linkCount = ucSpec.links.filter((link) => link.useCaseId === target.id).length
    const depCount = ucSpec.dependencies.filter(
      (dep) => dep.fromId === target.id || dep.toId === target.id,
    ).length
    if (linkCount > 0 || depCount > 0) {
      const parts = [
        linkCount > 0 ? copy.current.nLinks(linkCount) : '',
        depCount > 0 ? copy.current.nDeps(depCount) : '',
      ].filter(Boolean)
      const confirmed = window.confirm(
        copy.current.confirmDelUseCase(target.name || copy.current.unnamed, parts.join(' / ')),
      )
      if (!confirmed) return
    }
    setUcSpec((current) => ({
      ...current,
      useCases: current.useCases.filter((item) => item.id !== target.id),
      links: current.links.filter((link) => link.useCaseId !== target.id),
      dependencies: current.dependencies.filter(
        (dep) => dep.fromId !== target.id && dep.toId !== target.id,
      ),
    }))
    setUcPositionsById(undefined)
  }

  const addUseCaseLinkItem = () =>
    setUcSpec((current) => {
      if (!current.actors.length || !current.useCases.length) return current
      return {
        ...current,
        links: [...current.links, newUseCaseLink(current.actors[0].id, current.useCases[0].id)],
      }
    })

  const removeUseCaseLinkItem = (target: UseCaseLinkDraft) =>
    setUcSpec((current) => ({
      ...current,
      links: current.links.filter((link) => link.id !== target.id),
    }))

  const replaceUseCaseDep = (next: UseCaseDepDraft) =>
    setUcSpec((current) => ({
      ...current,
      dependencies: current.dependencies.map((dep) => (dep.id === next.id ? next : dep)),
    }))

  const addUseCaseDepItem = () =>
    setUcSpec((current) => {
      if (current.useCases.length < 2) return current
      return {
        ...current,
        dependencies: [
          ...current.dependencies,
          newUseCaseDep('include', current.useCases[0].id, current.useCases[1].id),
        ],
      }
    })

  const removeUseCaseDepItem = (target: UseCaseDepDraft) =>
    setUcSpec((current) => ({
      ...current,
      dependencies: current.dependencies.filter((dep) => dep.id !== target.id),
    }))

  const addEntity = () =>
    setSpec((current) => ({
      ...current,
      entities: [...current.entities, newEntity(uniqueName(copy.current.entityDefault, current.entities.map((entity) => entity.name)))],
    }))

  const removeEntity = (target: EntityDraft) => {
    const affected = spec.relations.filter((relation) => relation.ends.some((end) => end.entityId === target.id))
    if (affected.length) {
      const name = target.name.trim() || copy.current.unnamedEntity
      const confirmed = window.confirm(copy.current.confirmDelEntity(name, affected.length))
      if (!confirmed) return
    }
    setSpec((current) => ({
      ...current,
      entities: current.entities.filter((entity) => entity.id !== target.id),
      relations: current.relations.map((relation) => ({
        ...relation,
        ends: relation.ends.map((end) =>
          end.entityId === target.id ? { ...end, entityId: '', missingName: target.name } : end,
        ),
      })),
    }))
  }

  const addRelation = () =>
    setSpec((current) =>
      current.entities.length < 2 ? current : { ...current, relations: [...current.relations, newRelation(current)] },
    )

  const removeRelation = (target: RelationDraft) =>
    setSpec((current) => ({ ...current, relations: current.relations.filter((relation) => relation.id !== target.id) }))

  const replaceSeqParticipant = (next: SequenceParticipantDraft) =>
    setSeqSpec((current) => ({
      ...current,
      participants: current.participants.map((participant) => (participant.id === next.id ? next : participant)),
    }))

  const replaceSeqMessage = (next: SequenceMessageDraft) =>
    setSeqSpec((current) => ({
      ...current,
      messages: current.messages.map((message) => (message.id === next.id ? next : message)),
    }))

  const addSeqParticipant = (kind: SequenceParticipantKind) =>
    setSeqSpec((current) => ({
      ...current,
      participants: [
        ...current.participants,
        newSequenceParticipant(
          uniqueName(copy.current.participantDefault, current.participants.map((participant) => participant.name)),
          kind,
        ),
      ],
    }))

  const removeSeqParticipant = (target: SequenceParticipantDraft) => {
    if (generatingRef.current || submitting.current) return
    const messageCount = seqSpec.messages.filter(
      (message) => message.fromId === target.id || message.toId === target.id,
    ).length
    if (messageCount > 0) {
      const confirmed = window.confirm(
        copy.current.confirmDelSeqParticipant(target.name || copy.current.unnamed, messageCount),
      )
      if (!confirmed) return
    }
    setSeqSpec((current) => ({
      ...current,
      participants: current.participants.filter((participant) => participant.id !== target.id),
      messages: current.messages.filter(
        (message) => message.fromId !== target.id && message.toId !== target.id,
      ),
    }))
  }

  const addSeqMessage = () =>
    setSeqSpec((current) => {
      if (current.participants.length < 2) return current
      const from = current.participants[0]
      const to = current.participants[1]
      return {
        ...current,
        messages: [
          ...current.messages,
          newSequenceMessage(from.id, to.id, copy.current.messageDefault),
        ],
      }
    })

  const removeSeqMessage = (target: SequenceMessageDraft) =>
    setSeqSpec((current) => ({
      ...current,
      messages: current.messages.filter((message) => message.id !== target.id),
    }))

  const loadErSample = async () => {
    if (generatingRef.current || submitting.current) return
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
            run: () => document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
          }
        : { label: copy.current.goLogin, run: onLogin },
    })
  }

  const loadUseCaseSample = async () => {
    if (generatingRef.current || submitting.current) return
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
            run: () => document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
          }
        : { label: copy.current.goLogin, run: onLogin },
    })
  }

  const loadSequenceSample = async () => {
    if (generatingRef.current || submitting.current) return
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
            run: () => document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
          }
        : { label: copy.current.goLogin, run: onLogin },
    })
  }

  const handleLoadSample = async () => {
    if (isSequence) await loadSequenceSample()
    else if (isUseCase) await loadUseCaseSample()
    else await loadErSample()
  }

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

  const importFile = async (file: File) => {
    if (generatingRef.current || submitting.current) return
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
      const nodes = [...parsed.spec.actors, ...parsed.spec.useCases]
      const positions = positionsByName(nodes, parsed.positionsById)
      const canRender = !validateUseCaseSpec(parsed.spec).some((issue) => issue.level === 'error')
      const labels = parsed.spec.dependencies.map(({ id }) => parsed.labelPositionsById?.[id] ?? null)
      const rendered = token && canRender ? await renderUseCaseDraft(parsed.spec, positions, undefined, labels) : false
      setNotice({
        title: copy.current.importedUc(
          file.name,
          rendered,
          parsed.spec.actors.length,
          parsed.spec.useCases.length,
        ),
        items: rendered
          ? parsed.notices
          : [
              !canRender ? copy.current.fixLeftFirst :
                token ? copy.current.specReadyRelayout : copy.current.specReadyLogin,
              ...parsed.notices,
            ],
        action: rendered
          ? {
              label: copy.current.viewPreview,
              run: () => document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
            }
          : !token && canRender ? { label: copy.current.goLogin, run: onLogin } : undefined,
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
      setDiagramKind('sequence')
      setSeqSpec(parsed.spec)
      setSeqSource('')
      setSeqPositionsById(parsed.positionsById)
      setSeqManualOpen(true)
      setError(null)
      setTab('overview')
      lastGeneratedSeqSpec.current = parsed.spec
      const canRender = !validateSequenceSpec(parsed.spec).some((issue) => issue.level === 'error')
      const namedPositions = positionsByName(parsed.spec.participants, parsed.positionsById)
      const rendered = token && canRender ? await renderSequenceDraft(parsed.spec, namedPositions) : false
      setNotice({
        title: copy.current.importedSeq(
          file.name,
          rendered,
          parsed.spec.participants.length,
          parsed.spec.messages.length,
        ),
        items: rendered
          ? parsed.notices
          : [
              !canRender ? copy.current.fixLeftFirst :
                token ? copy.current.specReadyRelayout : copy.current.specReadyLogin,
              ...parsed.notices,
            ],
        action: rendered
          ? {
              label: copy.current.viewPreview,
              run: () => document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
            }
          : !token && canRender ? { label: copy.current.goLogin, run: onLogin } : undefined,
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
    setDiagramKind('er')
    setSpec(parsed.spec)
    setErSource('')
    setPositionsById(parsed.positionsById)
    setRelationPositionsById(parsed.relationPositionsById)
    setAttributePositionsById(parsed.attributePositionsById)
    setError(null)
    setTab('overview')
    lastGeneratedSpec.current = parsed.spec
    const namedPositions = positionsByName(parsed.spec.entities, parsed.positionsById)
    const relationPositions = parsed.spec.relations.map(({ id }) => parsed.relationPositionsById?.[id] ?? null)
    const rendered = token ? await renderDraft(parsed.spec, namedPositions, undefined, relationPositions, attributePoints(parsed.spec, parsed.attributePositionsById)) : false
    setNotice({
      title: copy.current.imported(
        file.name,
        rendered,
        parsed.spec.entities.length,
        parsed.spec.relations.length,
      ),
      items: rendered
        ? parsed.notices
        : [
            token ? copy.current.specReadyRender : copy.current.specReadyLogin,
            ...parsed.notices,
          ],
      action: token
        ? {
            label: copy.current.viewPreview,
            run: () => document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
          }
        : { label: copy.current.goLogin, run: onLogin },
    })
  }

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // 清空 value，才能重复选择同一个文件
    event.target.value = ''
    if (file) void importFile(file)
  }

  const handleExport = () => {
    if (isSequence) {
      const payload = toSequenceJson(seqSpec, savedSeqPositions)
      const name = `${safeFileName(seqSpec.title.trim() || 'sequence-spec')}.json`
      downloadText(name, `${JSON.stringify(payload, null, 2)}\n`)
      setNotice({
        title: copy.current.exported(name),
        items: [savedSeqPositions ? copy.current.exportedWithLayout : copy.current.exportedSeq],
      })
      return
    }
    if (isUseCase) {
      const payload = toUseCaseJson(ucSpec, savedUcPositions, savedUcLabelPositions)
      const name = `${safeFileName(ucSpec.title.trim() || ucSpec.system.trim() || 'usecase-spec')}.json`
      downloadText(name, `${JSON.stringify(payload, null, 2)}\n`)
      setNotice({
        title: copy.current.exported(name),
        items: [activeSavedPositions ? copy.current.exportedWithLayout : copy.current.exportedUc],
      })
      return
    }
    const payload = toJsonSpec(spec, savedPositions, savedRelationPositions, attributePoints(spec, attributePositionsById))
    const name = `${safeFileName(spec.title.trim() || 'er-spec')}.json`
    downloadText(name, `${JSON.stringify(payload, null, 2)}\n`)
    setNotice({
      title: copy.current.exported(name),
      items: [savedPositions ? copy.current.exportedErPos : copy.current.exportedEr],
    })
  }

  const handleDownload = (url: string, filename: string) => downloadDataUrl(url, filename)

  const handleDownloadAll = () => {
    if (!activeResult) return
    const images = [activeResult.overview, ...activeResult.entities]
    images.forEach((image, index) => {
      window.setTimeout(() => downloadDataUrl(image.url, image.filename), index * 400)
    })
  }

  const handleVectorExport = async (exportFormat: 'pdf', all: boolean) => {
    if (!token || !activeResult || stale || submitting.current || generatingRef.current) return
    submitting.current = true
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
      images.forEach((image, index) => {
        window.setTimeout(() => downloadDataUrl(image.url, image.filename), index * 400)
      })
    } catch (caught) {
      setError({
        title: copy.current.layoutFailed,
        detail: caught instanceof Error ? caught.message : copy.current.unknownError,
        action: caught instanceof ApiError && caught.status === 401 ? 'login' : undefined,
        keptPreview: true,
      })
    } finally {
      submitting.current = false
      setLoading(false)
    }
  }

  return (
    <div className="app">
      <WorkbenchTopbar
        diagramKind={diagramKind}
        generating={generating}
        onStopGeneration={() => generationController.current?.abort()}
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
