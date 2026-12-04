import { useCallback, useLayoutEffect, useRef } from 'react'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { EditDraft } from '../assistantEdits'
import { ApiError, renderSpec, renderSequenceSpec, renderUseCaseSpec } from '../api'
import type { AppCopy } from '../appLocale'
import { reframeDiagrams } from '../canvasRatio'
import type { LayoutQuality } from '../generationFeedback'
import { attributePoints, signatureOf, toJsonSpec, validateSpec } from '../spec'
import {
  reorderMessagesByY,
  signatureOfSequence,
  toSequenceJson,
  validateSequenceSpec,
} from '../sequenceSpec'
import { signatureOfUseCase, toUseCaseJson, validateUseCaseSpec } from '../usecaseSpec'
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
  result: RenderResult | null
  ucResult: RenderResult | null
  seqResult: RenderResult | null
  setResult: Setter<RenderResult | null>
  setUcResult: Setter<RenderResult | null>
  setSeqResult: Setter<RenderResult | null>
  originalResult: MutableRefObject<RenderResult | null>
  originalUcResult: MutableRefObject<RenderResult | null>
  originalSeqResult: MutableRefObject<RenderResult | null>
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

  const seqRenderGen = useRef(0)
  const activeDiagram = useRef<DiagramKind>(isSequence ? 'sequence' : isUseCase ? 'usecase' : 'er')
  useLayoutEffect(() => {
    activeDiagram.current = isSequence ? 'sequence' : isUseCase ? 'usecase' : 'er'
  }, [isSequence, isUseCase])

  const renderDraft = useCallback(async (
    snapshot: SpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
    relationPositions?: RelationPositions,
    attributePositions?: [number, number][][],
    options?: RenderOptions,
  ) => {
    if (busy.submitting.current) return false
    if (!token) {
      setError({ title: copy.current.needLogin, detail: copy.current.needLoginRender, action: 'login' })
      return false
    }
    if (validateSpec(snapshot).some((issue) => issue.level === 'error')) return false
    const targetFormat = options?.format ?? format
    const targetRatio = options?.ratio ?? ratio
    const targetStyle = options?.renderStyle ?? renderStyle
    busy.submitting.current = true
    setLoading(true)
    setError(null)
    setLayoutFeedback((current) => ({ ...current, er: undefined }))
    try {
      const payload = toJsonSpec(snapshot, positions, relationPositions)
      if (positions && attributePositions) payload.attributePositions = attributePositions
      const response = await renderSpec(payload, targetFormat, targetRatio, token, targetStyle, options?.signal)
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
      originalResult.current = nextResult
      setResult(nextResult)
      setTab((previous) =>
        previous === 'overview' || response.entities.some((entry) => entry.entity === previous) ? previous : 'overview',
      )
      return true
    } catch (caught) {
      if (options?.signal?.aborted) return false
      setLayoutFeedback((current) => ({
        ...current,
        er: caught instanceof ApiError ? caught.layoutQuality : undefined,
      }))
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
      busy.submitting.current = false
      setLoading(false)
    }
  }, [
    busy,
    copy,
    format,
    positionsById,
    ratio,
    relationPositionsById,
    renderStyle,
    setAttributePositionsById,
    setError,
    setLayoutFeedback,
    setLoading,
    setPositionsById,
    setRelationPositionsById,
    setResult,
    setTab,
    token,
    originalResult,
  ])

  const applyCardinality = useCallback(async (source: SpecDraft, draft: SpecDraft) => {
    if (currentSpec.current !== source || busy.generatingRef.current || busy.submitting.current) return false
    return renderDraft(draft, savedPositions, () => {
      if (currentSpec.current !== source) return false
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
    if (!busy.generatingRef.current) {
      return renderDraft(
        spec,
        positions,
        undefined,
        positions ? relationPositions : undefined,
        attributes,
      )
    }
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
    if (busy.submitting.current) return false
    if (!token) {
      setError({ title: copy.current.needLogin, detail: copy.current.needLoginUcRender, action: 'login' })
      return false
    }
    if (validateUseCaseSpec(snapshot).some((issue) => issue.level === 'error')) return false
    const targetFormat = options?.format ?? format
    const targetRatio = options?.ratio ?? ratio
    const targetStyle = options?.renderStyle ?? renderStyle
    busy.submitting.current = true
    setLoading(true)
    setError(null)
    setLayoutFeedback((current) => ({ ...current, usecase: undefined }))
    try {
      const response = await renderUseCaseSpec(
        toUseCaseJson(snapshot, positions, labelPositions),
        targetFormat,
        targetRatio,
        token,
        targetStyle,
        options?.signal,
      )
      options?.signal?.throwIfAborted()
      if (commit && !commit()) return false
      setLayoutFeedback((current) => ({ ...current, usecase: response.layoutQuality }))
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
      originalUcResult.current = nextResult
      setUcResult(nextResult)
      setTab('overview')
      return true
    } catch (caught) {
      if (options?.signal?.aborted) return false
      setLayoutFeedback((current) => ({
        ...current,
        usecase: caught instanceof ApiError ? caught.layoutQuality : undefined,
      }))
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
      busy.submitting.current = false
      setLoading(false)
    }
  }, [
    busy,
    copy,
    format,
    ratio,
    renderStyle,
    setError,
    setLayoutFeedback,
    setLoading,
    setTab,
    setUcLabelPositionsById,
    setUcPositionsById,
    setUcResult,
    token,
    ucLabelPositionsById,
    ucPositionsById,
    originalUcResult,
  ])

  const renderSequenceDraft = useCallback(async (
    snapshot: SequenceSpecDraft,
    positions?: DiagramPositions,
    commit?: () => boolean,
    options?: RenderOptions,
  ) => {
    if (busy.submitting.current) return false
    if (!token) {
      setError({ title: copy.current.needLogin, detail: copy.current.needLoginSeqRender, action: 'login' })
      return false
    }
    if (validateSequenceSpec(snapshot).some((issue) => issue.level === 'error')) return false
    const targetFormat = options?.format ?? format
    const targetRatio = options?.ratio ?? ratio
    const targetStyle = options?.renderStyle ?? renderStyle
    const renderGen = ++seqRenderGen.current
    busy.submitting.current = true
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
        busy.submitting.current = false
        setLoading(false)
      }
    }
  }, [
    busy,
    copy,
    format,
    ratio,
    renderStyle,
    setError,
    setLayoutFeedback,
    setLoading,
    setSeqPositionsById,
    setSeqResult,
    setTab,
    token,
    originalSeqResult,
  ])

  const applyRename = useCallback(async (source: EditDraft, draft: EditDraft, kind: 'er' | 'usecase' | 'sequence') => {
    if (busy.generatingRef.current || busy.submitting.current || activeDiagram.current !== kind) return false
    if (kind === 'sequence' && 'participants' in source && 'participants' in draft) {
      if (currentSeqSpec.current !== source) return false
      const sameNodes = source.participants.length === draft.participants.length
        && draft.participants.every((node) => source.participants.some((old) => old.id === node.id))
      const points = sameNodes && savedSeqPositions
        ? Object.fromEntries(draft.participants.map((node) => {
            const old = source.participants.find((item) => item.id === node.id)!
            return [node.name, savedSeqPositions[old.name]]
          }))
        : undefined
      return renderSequenceDraft(draft, points, () => {
        if (activeDiagram.current !== 'sequence' || currentSeqSpec.current !== source) return false
        setSeqSpec(draft)
        return true
      })
    }
    if (kind === 'usecase' && 'actors' in source && 'actors' in draft) {
      if (currentUcSpec.current !== source) return false
      const oldNodes = [...source.actors, ...source.useCases]
      const sameNodes = oldNodes.length === draft.actors.length + draft.useCases.length
        && [...draft.actors, ...draft.useCases].every((node) => oldNodes.some((old) => old.id === node.id))
      const points = sameNodes && savedUcPositions
        ? Object.fromEntries([...draft.actors, ...draft.useCases].map((node) => {
            const old = oldNodes.find((item) => item.id === node.id)!
            return [node.name, savedUcPositions[old.name]]
          }))
        : undefined
      return renderUseCaseDraft(draft, points, () => {
        if (activeDiagram.current !== 'usecase' || currentUcSpec.current !== source) return false
        setUcSpec(draft)
        return true
      }, sameNodes ? savedUcLabelPositions : undefined)
    }
    if (kind === 'er' && 'entities' in source && 'entities' in draft) {
      if (currentSpec.current !== source) return false
      const points = savedPositions && Object.fromEntries(draft.entities.map((node) => {
        const old = source.entities.find((item) => item.id === node.id)!
        return [node.name, savedPositions[old.name]]
      }))
      return renderDraft(draft, points, () => {
        if (activeDiagram.current !== 'er' || currentSpec.current !== source) return false
        setSpec(draft)
        return true
      }, savedRelationPositions)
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
  ])

  const applyRatio = async () => {
    const source = isSequence
      ? originalSeqResult.current
      : isUseCase
        ? originalUcResult.current
        : originalResult.current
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
      busy.submitting.current = false
      setLoading(false)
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
