import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import { kindSetter } from '../kindState'
import type { EditDraft } from '../assistantEdits'
import { ApiError, renderSpec, renderSequenceSpec, renderUseCaseSpec } from '../api'
import type { AppCopy } from '../appLocale'
import { reframeDiagrams } from '../canvasRatio'
import type { LayoutQuality } from '../generationFeedback'
import { attributePoints, signatureOf, toJsonSpec, validateSpec } from '../spec'
import {
  signatureOfSequence,
  toSequenceJson,
  validateSequenceSpec,
} from '../sequenceSpec'
import { keepUseCaseLayout, positionsFromUseCaseLayout, signatureOfUseCase, toUseCaseJson, validateUseCaseSpec } from '../usecaseSpec'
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
import type { WorkbenchError } from '../workbenchTypes'

type Setter<T> = Dispatch<SetStateAction<T>>
type PositionsSetter = Dispatch<SetStateAction<DiagramPositions | undefined>>

type RenderOptions = Pick<WorkbenchDraftSnapshot, 'format' | 'ratio' | 'renderStyle'> & {
  signal?: AbortSignal
}

interface BusyRefs {
  generatingRef: MutableRefObject<boolean>
  submitting: MutableRefObject<boolean>
  pendingRender: MutableRefObject<(() => void) | null>
}

interface Args {
  isSequence: boolean
  isUseCase: boolean
  token?: string
  copy: MutableRefObject<AppCopy>
  busy: BusyRefs
  format: ImageFormat
  ratio: CanvasRatio
  renderStyle: RenderStyle
  ratioOnly: boolean
  ratioPending: boolean
  stale: boolean
  spec: SpecDraft
  ucSpec: UseCaseSpecDraft
  seqSpec: SequenceSpecDraft
  setSpec: Setter<SpecDraft>
  setUcSpec: Setter<UseCaseSpecDraft>
  setSeqSpec: Setter<SequenceSpecDraft>
  resultByKind: Record<DiagramKind, RenderResult | null>
  setResultByKind: Setter<Record<DiagramKind, RenderResult | null>>
  originalByKind: MutableRefObject<Record<DiagramKind, RenderResult | null>>
  currentSpec: MutableRefObject<SpecDraft>
  currentUcSpec: MutableRefObject<UseCaseSpecDraft>
  currentSeqSpec: MutableRefObject<SequenceSpecDraft>
  positionsById?: DiagramPositions
  relationPositionsById?: DiagramPositions
  attributePositionsById?: DiagramPositions
  ucPositionsById?: DiagramPositions
  ucLabelPositionsById?: DiagramPositions
  setPositionsById: PositionsSetter
  setRelationPositionsById: PositionsSetter
  setAttributePositionsById: PositionsSetter
  setUcPositionsById: PositionsSetter
  setUcLabelPositionsById: PositionsSetter
  setSeqPositionsById: PositionsSetter
  savedPositions?: DiagramPositions
  savedRelationPositions: RelationPositions
  savedUcPositions?: DiagramPositions
  savedUcLabelPositions: RelationPositions
  savedSeqPositions?: DiagramPositions
  setLayoutFeedback: Setter<Partial<Record<DiagramKind, LayoutQuality>>>
  setLoading: Setter<boolean>
  setError: Setter<WorkbenchError | null>
  setTab: Setter<string>
}

/** 三种图的出图、比例重框、拖拽微调与助手改图提交 */
export function useWorkbenchRender(args: Args) {
  const {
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
  } = args

  const result = resultByKind.er
  const ucResult = resultByKind.usecase
  const seqResult = resultByKind.sequence
  const setResult = useMemo(() => kindSetter(setResultByKind, 'er'), [setResultByKind])
  const setUcResult = useMemo(() => kindSetter(setResultByKind, 'usecase'), [setResultByKind])
  const setSeqResult = useMemo(() => kindSetter(setResultByKind, 'sequence'), [setResultByKind])

  const seqRenderGen = useRef(0)
  const activeDiagram = useRef<DiagramKind>(isSequence ? 'sequence' : isUseCase ? 'usecase' : 'er')
  useLayoutEffect(() => {
    activeDiagram.current = isSequence ? 'sequence' : isUseCase ? 'usecase' : 'er'
  }, [isSequence, isUseCase])

  const flushPendingRender = () => {
    const next = busy.pendingRender.current
    busy.pendingRender.current = null
    if (next) queueMicrotask(next)
  }

  /** 三种图共用：登录检查、busy 锁、layoutFeedback、统一 catch/finally */
  const withRenderLock = useCallback(async (
    kind: DiagramKind,
    loginDetail: string,
    failTitle: string,
    options: RenderOptions | undefined,
    run: (targets: {
      targetFormat: ImageFormat
      targetRatio: CanvasRatio
      targetStyle: RenderStyle
    }) => Promise<boolean>,
    opts?: {
      onStart?: () => void
      /** 时序图并发出图：仅最新一代清理 busy */
      shouldFinish?: () => boolean
      ignoreError?: () => boolean
    },
  ) => {
    if (busy.submitting.current) return false
    if (!token) {
      setError({ title: copy.current.needLogin, detail: loginDetail, action: 'login' })
      return false
    }
    const targetFormat = options?.format ?? format
    const targetRatio = options?.ratio ?? ratio
    const targetStyle = options?.renderStyle ?? renderStyle
    opts?.onStart?.()
    busy.submitting.current = true
    setLoading(true)
    setError(null)
    setLayoutFeedback((current) => ({ ...current, [kind]: undefined }))
    try {
      return await run({ targetFormat, targetRatio, targetStyle })
    } catch (caught) {
      if (options?.signal?.aborted || opts?.ignoreError?.()) return false
      setLayoutFeedback((current) => ({
        ...current,
        [kind]: caught instanceof ApiError ? caught.layoutQuality : undefined,
      }))
      const detail = caught instanceof ApiError ? caught.message : ((caught as Error)?.message ?? copy.current.unknownError)
      const needLogin = caught instanceof ApiError && caught.status === 401
      setError({
        title: needLogin ? copy.current.needLogin : failTitle,
        detail,
        action: needLogin ? 'login' : undefined,
        keptPreview: true,
      })
      return false
    } finally {
      if (!opts?.shouldFinish || opts.shouldFinish()) {
        busy.submitting.current = false
        setLoading(false)
        flushPendingRender()
      }
    }
  }, [busy, copy, format, ratio, renderStyle, setError, setLayoutFeedback, setLoading, token])

  const renderDraft = useCallback(async (
    snapshot: SpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
    relationPositions?: RelationPositions,
    attributePositions?: [number, number][][],
    options?: RenderOptions,
  ) => {
    if (validateSpec(snapshot).some((issue) => issue.level === 'error')) return false
    return withRenderLock(
      'er',
      copy.current.needLoginRender,
      copy.current.layoutFailed,
      options,
      async ({ targetFormat, targetRatio, targetStyle }) => {
        const payload = toJsonSpec(snapshot, positions, relationPositions)
        if (positions && attributePositions) payload.attributePositions = attributePositions
        const response = await renderSpec(payload, targetFormat, targetRatio, token!, targetStyle, options?.signal)
        options?.signal?.throwIfAborted()
        if (commit && !commit()) return false
        setLayoutFeedback((current) => ({ ...current, er: response.layoutQuality }))
        const nextPositions = positions && Object.fromEntries(
          snapshot.entities.map(({ id, name }) => [id, positions[name.trim()]]),
        )
        setPositionsById((current) => (current === positionsById ? nextPositions : current))
        const nextRelationPositions = positions && relationPositions?.some(Boolean)
          ? Object.fromEntries(snapshot.relations.flatMap(({ id }, index) => {
              const point = relationPositions[index]
              return point ? [[id, point]] : []
            }))
          : undefined
        setRelationPositionsById((current) => (current === relationPositionsById ? nextRelationPositions : current))
        setAttributePositionsById(positions && attributePositions
          ? Object.fromEntries(
              snapshot.relations.flatMap((r, i) => r.attrs.map((a, j) => [a.id, attributePositions[i][j]])),
            )
          : undefined)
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
        originalByKind.current.er = nextResult
        setResult(nextResult)
        setTab((previous) =>
          previous === 'overview' || response.entities.some((entry) => entry.entity === previous) ? previous : 'overview',
        )
        return true
      },
    )
  }, [
    copy,
    positionsById,
    relationPositionsById,
    setAttributePositionsById,
    setLayoutFeedback,
    setPositionsById,
    setRelationPositionsById,
    setResult,
    setTab,
    token,
    originalByKind,
    withRenderLock,
  ])

  const sameErDraft = (left: SpecDraft, right: SpecDraft) => left === right || signatureOf(left) === signatureOf(right)
  const sameUcDraft = (left: UseCaseSpecDraft, right: UseCaseSpecDraft) => left === right || signatureOfUseCase(left) === signatureOfUseCase(right)
  const sameSeqDraft = (left: SequenceSpecDraft, right: SequenceSpecDraft) => left === right || signatureOfSequence(left) === signatureOfSequence(right)

  const applyCardinality = useCallback(async (source: SpecDraft, draft: SpecDraft) => {
    if (!sameErDraft(currentSpec.current, source) || busy.generatingRef.current || busy.submitting.current) return false
    return renderDraft(draft, savedPositions, () => {
      if (!sameErDraft(currentSpec.current, source)) return false
      setSpec(draft)
      return true
    }, savedRelationPositions)
  }, [busy, currentSpec, renderDraft, savedPositions, savedRelationPositions, setSpec])

  const handleRender = (
    positions?: DiagramPositions,
    relationPositions = savedRelationPositions,
  ) => {
    const attributes = positions && !stale
      ? result?.layout?.attributePositions?.map((points, index) => {
          const old = result.layout?.relations?.find((r) => r.index === index)
          const next = relationPositions[index]
          const dx = old && next ? next[0] - old.x : 0
          const dy = old && next ? next[1] - old.y : 0
          return points.map(([x, y]): [number, number] => [x + dx, y + dy])
        })
      : positions
        ? attributePoints(spec, attributePositionsById)
        : undefined
    if (busy.generatingRef.current) return false
    return renderDraft(
      spec,
      positions,
      undefined,
      positions ? relationPositions : undefined,
      attributes,
    )
  }

  const layoutPositions = (): DiagramPositions => Object.fromEntries(
    result?.layout?.entities.map(({ entity, x, y }) => [entity, [x, y]]) ?? [],
  )

  const renderUseCaseDraft = useCallback(async (
    snapshot: UseCaseSpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
    labelPositions?: RelationPositions,
    options?: RenderOptions,
  ) => {
    if (validateUseCaseSpec(snapshot).some((issue) => issue.level === 'error')) return false
    return withRenderLock(
      'usecase',
      copy.current.needLoginUcRender,
      copy.current.ucLayoutFailed,
      options,
      async ({ targetFormat, targetRatio, targetStyle }) => {
        const response = await renderUseCaseSpec(
          toUseCaseJson(snapshot, positions, labelPositions),
          targetFormat,
          targetRatio,
          token!,
          targetStyle,
          options?.signal,
        )
        options?.signal?.throwIfAborted()
        if (commit && !commit()) return false
        // 已出图且只剩无法避免的交叉时，由预览徽标说明，不再按排版失败报错。
        setLayoutFeedback((current) => ({
          ...current,
          usecase: response.layout?.unavoidableCrossings ? undefined : response.layoutQuality,
        }))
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
        setUcLabelPositionsById((current) => (current === ucLabelPositionsById ? nextLabels : current))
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
        originalByKind.current.usecase = nextResult
        setUcResult(nextResult)
        setTab('overview')
        return true
      },
    )
  }, [
    copy,
    setLayoutFeedback,
    setTab,
    setUcLabelPositionsById,
    setUcPositionsById,
    setUcResult,
    token,
    ucLabelPositionsById,
    ucPositionsById,
    originalByKind,
    withRenderLock,
  ])

  const renderSequenceDraft = useCallback(async (
    snapshot: SequenceSpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
    options?: RenderOptions,
  ) => {
    if (validateSequenceSpec(snapshot).some((issue) => issue.level === 'error')) return false
    let renderGen = 0
    return withRenderLock(
      'sequence',
      copy.current.needLoginSeqRender,
      copy.current.seqLayoutFailed,
      options,
      async ({ targetFormat, targetRatio, targetStyle }) => {
        const response = await renderSequenceSpec(
          toSequenceJson(snapshot, positions),
          targetFormat,
          targetRatio,
          token!,
          targetStyle,
          options?.signal,
        )
        options?.signal?.throwIfAborted()
        if (renderGen !== seqRenderGen.current) return false
        if (commit && !commit()) return false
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
        originalByKind.current.sequence = nextResult
        setSeqResult(nextResult)
        setTab('overview')
        return true
      },
      {
        onStart: () => { renderGen = ++seqRenderGen.current },
        shouldFinish: () => renderGen === seqRenderGen.current,
        ignoreError: () => renderGen !== seqRenderGen.current,
      },
    )
  }, [
    copy,
    setLayoutFeedback,
    setSeqPositionsById,
    setSeqResult,
    setTab,
    token,
    originalByKind,
    withRenderLock,
  ])

  const applyRename = useCallback(async (source: EditDraft, draft: EditDraft, kind: 'er' | 'usecase' | 'sequence') => {
    if (busy.generatingRef.current || busy.submitting.current || activeDiagram.current !== kind) return false
    if (kind === 'sequence' && 'participants' in source && 'participants' in draft) {
      if (!sameSeqDraft(currentSeqSpec.current, source)) return false
      const sameNodes = source.participants.length === draft.participants.length
        && draft.participants.every((node) => source.participants.some((old) => old.id === node.id))
      const points = sameNodes && savedSeqPositions
        ? Object.fromEntries(draft.participants.map((node) => {
            const old = source.participants.find((item) => item.id === node.id)!
            return [node.name, savedSeqPositions[old.name]]
          }))
        : undefined
      return renderSequenceDraft(draft, points, () => {
        if (activeDiagram.current !== 'sequence' || !sameSeqDraft(currentSeqSpec.current, source)) return false
        setSeqSpec(draft)
        return true
      })
    }
    if (kind === 'usecase' && 'actors' in source && 'actors' in draft) {
      if (!sameUcDraft(currentUcSpec.current, source)) return false
      const oldNodes = [...source.actors, ...source.useCases]
      const sameNodes = oldNodes.length === draft.actors.length + draft.useCases.length
        && [...draft.actors, ...draft.useCases].every((node) => oldNodes.some((old) => old.id === node.id))
      const commit = () => {
        if (activeDiagram.current !== 'usecase' || !sameUcDraft(currentUcSpec.current, source)) return false
        setUcSpec(draft)
        return true
      }
      const kept = sameNodes && savedUcPositions
        ? Object.fromEntries([...draft.actors, ...draft.useCases].map((node) => {
            const old = oldNodes.find((item) => item.id === node.id)!
            return [node.name, savedUcPositions[old.name]]
          }))
        : undefined
      if (kept) return renderUseCaseDraft(draft, kept, commit, savedUcLabelPositions)
      if (!sameNodes) {
        const previous = savedUcPositions ?? positionsFromUseCaseLayout(source, ucResult?.layout?.entities)
        const placed = previous ? keepUseCaseLayout(source, draft, previous) : undefined
        if (placed && await renderUseCaseDraft(draft, placed, commit)) return true
        if (!sameUcDraft(currentUcSpec.current, source)) return false
      }
      return renderUseCaseDraft(draft, undefined, commit)
    }
    if (kind === 'er' && 'entities' in source && 'entities' in draft) {
      if (!sameErDraft(currentSpec.current, source)) return false
      const sameNodes = source.entities.length === draft.entities.length
        && draft.entities.every((node) => source.entities.some((old) => old.id === node.id))
      const points = sameNodes && savedPositions
        ? Object.fromEntries(draft.entities.map((node) => {
            const old = source.entities.find((item) => item.id === node.id)!
            return [node.name, savedPositions[old.name]]
          }))
        : undefined
      return renderDraft(draft, points, () => {
        if (activeDiagram.current !== 'er' || !sameErDraft(currentSpec.current, source)) return false
        setSpec(draft)
        return true
      }, sameNodes ? savedRelationPositions : undefined)
    }
    return false
  }, [
    busy,
    currentSpec,
    currentUcSpec,
    currentSeqSpec,
    renderDraft,
    renderUseCaseDraft,
    renderSequenceDraft,
    savedPositions,
    savedRelationPositions,
    savedUcPositions,
    savedUcLabelPositions,
    savedSeqPositions,
    setSpec,
    setUcSpec,
    setSeqSpec,
    ucResult,
  ])

  const applyRatio = async () => {
    const kind: DiagramKind = isSequence ? 'sequence' : isUseCase ? 'usecase' : 'er'
    const source = originalByKind.current[kind]
    if (!source || !ratioPending || busy.submitting.current || busy.generatingRef.current) return
    if (!isUseCase && !isSequence && !savedPositions) {
      await renderDraft(spec)
      return
    }
    busy.submitting.current = true
    setLoading(true)
    setError(null)
    try {
      const next = await reframeDiagrams(source, ratio)
      originalByKind.current[kind] = next
      if (isSequence) setSeqResult(next)
      else if (isUseCase) setUcResult(next)
      else setResult(next)
    } catch (caught) {
      setError({
        title: copy.current.ratioFailed,
        detail: (caught as Error).message || copy.current.retryLater,
        keptPreview: true,
      })
    } finally {
      busy.submitting.current = false
      setLoading(false)
      flushPendingRender()
    }
  }

  const renderCurrent = () => {
    if (ratioOnly) void applyRatio()
    else if (isSequence) void renderSequenceDraft(seqSpec, savedSeqPositions)
    else if (isUseCase) void renderUseCaseDraft(ucSpec, savedUcPositions, undefined, savedUcLabelPositions)
    else void handleRender(savedPositions)
  }

  const resetLayout = async () => {
    if (isSequence) {
      if (await renderSequenceDraft(seqSpec, undefined, () => {
        setSeqPositionsById(undefined)
        return true
      })) setTab('overview')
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

  const runOrQueue = (kick: () => void) => {
    // 出图中或生成中都只保留最新一次；生成结束后 submitting 解锁路径也会 flush
    if (busy.submitting.current || busy.generatingRef.current) {
      busy.pendingRender.current = kick
      return
    }
    kick()
  }

  const moveEntity = (entity: string, x: number, y: number) => {
    if (isSequence) {
      if (stale || !seqResult?.layout) return
      const positions = layoutSeqPositions()
      positions[entity] = [x, y]
      runOrQueue(() => { void renderSequenceDraft(seqSpec, positions) })
      return
    }
    if (isUseCase) {
      if (stale || !ucResult?.layout) return
      const positions = layoutUcPositions()
      positions[entity] = [x, y]
      runOrQueue(() => { void renderUseCaseDraft(ucSpec, positions, undefined, savedUcLabelPositions) })
      return
    }
    if (stale || !result?.layout) return
    const positions = layoutPositions()
    positions[entity] = [x, y]
    const pins = [...savedRelationPositions]
    for (const relation of result.layout.relations ?? []) {
      if (spec.relations[relation.index]) pins[relation.index] = [relation.x, relation.y]
    }
    runOrQueue(() => { void handleRender(positions, pins) })
  }

  const moveRelation = (index: number, x: number, y: number) => {
    if (stale) return
    if (isSequence) {
      // Message order is a business sequence, not a layout pin. Reorder from the spec editor.
      return
    }
    if (isUseCase) {
      if (!ucResult?.layout?.dependencyLabels?.some((label) => label.index === index)) return
      const pins = [...savedUcLabelPositions]
      pins[index] = [x, y]
      runOrQueue(() => { void renderUseCaseDraft(ucSpec, savedUcPositions, undefined, pins) })
      return
    }
    if (!result?.layout || !spec.relations[index]) return
    const pins = [...savedRelationPositions]
    for (const relation of result.layout.relations ?? []) {
      if (spec.relations[relation.index]) pins[relation.index] = [relation.x, relation.y]
    }
    pins[index] = [x, y]
    runOrQueue(() => { void handleRender(layoutPositions(), pins) })
  }

  return {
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
  }
}
