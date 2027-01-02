/** 工作台草稿：按登录账号写入 localStorage，刷新后恢复。不含渠道密钥。 */

import { workbenchDraftKey } from './brandStorage'
import { DESCRIBE_TEXT_MAX } from './limits'
import { CANVAS_RATIOS, DEFAULT_RENDER_STYLE, type CanvasRatio, type DiagramKind, type DiagramPositions, type ImageFormat, type RenderStyle, type SequenceSpecDraft, type SpecDraft, type UseCaseSpecDraft } from './types'
import { EMPTY_SEQUENCE_SPEC } from './sequenceSpec'
import { EMPTY_USECASE_SPEC } from './usecaseSpec'

export const WORKBENCH_DRAFT_VERSION = 1

export interface WorkbenchDraftSnapshot {
  version: number
  updatedAt: number
  diagramKind: DiagramKind
  er: {
    spec: SpecDraft
    describe: string
    sourceText?: string
    positionsById?: DiagramPositions
    relationPositionsById?: DiagramPositions
    attributePositionsById?: DiagramPositions
  }
  usecase: {
    spec: UseCaseSpecDraft
    describe: string
    sourceText?: string
    positionsById?: DiagramPositions
    labelPositionsById?: DiagramPositions
  }
  sequence: {
    spec: SequenceSpecDraft
    describe: string
    sourceText?: string
    positionsById?: DiagramPositions
  }
  renderStyle: RenderStyle
  format: ImageFormat
  ratio: CanvasRatio
}

const EMPTY_ER: SpecDraft = { title: '', entities: [], relations: [] }

function isPoint(value: unknown): value is [number, number] {
  return Array.isArray(value)
    && value.length === 2
    && value.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))
}

export function parsePositions(value: unknown): DiagramPositions | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const entries = Object.entries(value as Record<string, unknown>)
  if (!entries.length) return undefined
  const positions: DiagramPositions = {}
  for (const [id, point] of entries) {
    if (typeof id !== 'string' || !id || !isPoint(point)) return undefined
    positions[id] = [point[0], point[1]]
  }
  return positions
}

function isAttr(value: unknown): boolean {
  return !!value
    && typeof value === 'object'
    && typeof (value as { id?: unknown }).id === 'string'
    && typeof (value as { name?: unknown }).name === 'string'
    && typeof (value as { pk?: unknown }).pk === 'boolean'
}

export function parseErSpec(value: unknown): SpecDraft | null {
  if (!value || typeof value !== 'object') return null
  const title = (value as { title?: unknown }).title
  const entities = (value as { entities?: unknown }).entities
  const relations = (value as { relations?: unknown }).relations
  if (typeof title !== 'string' || !Array.isArray(entities) || !Array.isArray(relations)) return null
  for (const entity of entities) {
    if (!entity || typeof entity !== 'object') return null
    if (typeof (entity as { id?: unknown }).id !== 'string') return null
    if (typeof (entity as { name?: unknown }).name !== 'string') return null
    if (!Array.isArray((entity as { attrs?: unknown }).attrs)) return null
    if (!(entity as { attrs: unknown[] }).attrs.every(isAttr)) return null
  }
  for (const relation of relations) {
    if (!relation || typeof relation !== 'object') return null
    if (typeof (relation as { id?: unknown }).id !== 'string') return null
    if (typeof (relation as { name?: unknown }).name !== 'string') return null
    if (!Array.isArray((relation as { ends?: unknown }).ends)) return null
    if (!Array.isArray((relation as { attrs?: unknown }).attrs)) return null
    if (!(relation as { attrs: unknown[] }).attrs.every(isAttr)) return null
    for (const end of (relation as { ends: unknown[] }).ends) {
      if (!end || typeof end !== 'object') return null
      if (typeof (end as { entityId?: unknown }).entityId !== 'string') return null
      if (typeof (end as { card?: unknown }).card !== 'string') return null
    }
  }
  return value as SpecDraft
}

export function parseUcSpec(value: unknown): UseCaseSpecDraft | null {
  if (!value || typeof value !== 'object') return null
  const draft = value as UseCaseSpecDraft
  if (typeof draft.title !== 'string' || typeof draft.system !== 'string') return null
  if (!Array.isArray(draft.actors) || !Array.isArray(draft.useCases)) return null
  if (!Array.isArray(draft.links) || !Array.isArray(draft.dependencies)) return null
  for (const actor of draft.actors) {
    if (!actor || typeof actor.id !== 'string' || typeof actor.name !== 'string') return null
    if (actor.kind !== 'primary' && actor.kind !== 'secondary') return null
  }
  for (const useCase of draft.useCases) {
    if (!useCase || typeof useCase.id !== 'string' || typeof useCase.name !== 'string') return null
  }
  for (const link of draft.links) {
    if (!link || typeof link.id !== 'string' || typeof link.actorId !== 'string' || typeof link.useCaseId !== 'string') {
      return null
    }
  }
  for (const dep of draft.dependencies) {
    if (!dep || typeof dep.id !== 'string' || typeof dep.fromId !== 'string' || typeof dep.toId !== 'string') {
      return null
    }
    if (dep.kind !== 'include' && dep.kind !== 'extend' && dep.kind !== 'generalize') return null
  }
  return draft
}

export function parseSeqSpec(value: unknown): SequenceSpecDraft | null {
  if (!value || typeof value !== 'object') return null
  const draft = value as SequenceSpecDraft
  if (typeof draft.title !== 'string') return null
  if (!Array.isArray(draft.participants) || !Array.isArray(draft.messages)) return null
  for (const participant of draft.participants) {
    if (!participant || typeof participant.id !== 'string' || typeof participant.name !== 'string') return null
    if (participant.kind !== 'actor' && participant.kind !== 'object') return null
  }
  for (const message of draft.messages) {
    if (!message || typeof message.id !== 'string') return null
    if (typeof message.fromId !== 'string' || typeof message.toId !== 'string' || typeof message.label !== 'string') {
      return null
    }
    if (message.type !== 'sync' && message.type !== 'async' && message.type !== 'return') return null
  }
  return draft
}

function parseRenderStyle(value: unknown): RenderStyle {
  if (!value || typeof value !== 'object') return { ...DEFAULT_RENDER_STYLE }
  const font = (value as { font?: unknown }).font
  const fontSize = (value as { fontSize?: unknown }).fontSize
  const lineWidth = (value as { lineWidth?: unknown }).lineWidth
  const allowed = new Set(['simsun', 'simhei', 'msyh', 'simkai', 'simfang'])
  return {
    font: typeof font === 'string' && allowed.has(font) ? font as RenderStyle['font'] : DEFAULT_RENDER_STYLE.font,
    fontSize: typeof fontSize === 'number' && Number.isFinite(fontSize) ? fontSize : DEFAULT_RENDER_STYLE.fontSize,
    lineWidth: typeof lineWidth === 'number' && Number.isFinite(lineWidth) ? lineWidth : DEFAULT_RENDER_STYLE.lineWidth,
  }
}

export function isEmptyErSpec(spec: SpecDraft): boolean {
  return !spec.title.trim() && !spec.entities.length && !spec.relations.length
}

export function isEmptyUcSpec(spec: UseCaseSpecDraft): boolean {
  return !spec.title.trim()
    && !spec.system.trim()
    && !spec.actors.length
    && !spec.useCases.length
    && !spec.links.length
    && !spec.dependencies.length
}

export function isEmptySeqSpec(spec: SequenceSpecDraft): boolean {
  return !spec.title.trim() && !spec.participants.length && !spec.messages.length
}

export function isEmptyWorkbenchSnapshot(snapshot: WorkbenchDraftSnapshot): boolean {
  return isEmptyErSpec(snapshot.er.spec)
    && isEmptyUcSpec(snapshot.usecase.spec)
    && isEmptySeqSpec(snapshot.sequence.spec)
    && !snapshot.er.describe.trim()
    && !snapshot.usecase.describe.trim()
    && !snapshot.sequence.describe.trim()
}

export function parseWorkbenchDraft(raw: string): WorkbenchDraftSnapshot | null {
  try {
    const data = JSON.parse(raw) as unknown
    if (!data || typeof data !== 'object') return null
    const version = (data as { version?: unknown }).version
    if (version !== WORKBENCH_DRAFT_VERSION) return null
    const diagramKind = (data as { diagramKind?: unknown }).diagramKind
    if (diagramKind !== 'er' && diagramKind !== 'usecase' && diagramKind !== 'sequence') return null
    const er = (data as { er?: unknown }).er
    const usecase = (data as { usecase?: unknown }).usecase
    const sequence = (data as { sequence?: unknown }).sequence
    if (!er || typeof er !== 'object' || !usecase || typeof usecase !== 'object') return null
    const erSpec = parseErSpec((er as { spec?: unknown }).spec)
    const ucSpec = parseUcSpec((usecase as { spec?: unknown }).spec)
    if (!erSpec || !ucSpec) return null
    // 旧草稿可能没有 sequence 分支，缺省为空时序图
    let seqSpec: SequenceSpecDraft = structuredClone(EMPTY_SEQUENCE_SPEC)
    let seqDescribe = ''
    let seqSource: string | undefined
    let seqPositionsById: DiagramPositions | undefined
    if (sequence && typeof sequence === 'object') {
      const parsedSeq = parseSeqSpec((sequence as { spec?: unknown }).spec)
      if (!parsedSeq) return null
      const describeValue = (sequence as { describe?: unknown }).describe
      if (typeof describeValue !== 'string') return null
      seqSpec = parsedSeq
      seqDescribe = describeValue
      seqSource = parseSource((sequence as { sourceText?: unknown }).sourceText)
      seqPositionsById = parsePositions((sequence as { positionsById?: unknown }).positionsById)
    }
    const erDescribe = (er as { describe?: unknown }).describe
    const ucDescribe = (usecase as { describe?: unknown }).describe
    if (typeof erDescribe !== 'string' || typeof ucDescribe !== 'string') return null
    const format = (data as { format?: unknown }).format
    const ratio = (data as { ratio?: unknown }).ratio
    const updatedAt = (data as { updatedAt?: unknown }).updatedAt
    return {
      version: WORKBENCH_DRAFT_VERSION,
      updatedAt: typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? updatedAt : Date.now(),
      diagramKind,
      er: {
        spec: erSpec,
        describe: erDescribe,
        sourceText: parseSource((er as { sourceText?: unknown }).sourceText),
        positionsById: parsePositions((er as { positionsById?: unknown }).positionsById),
        relationPositionsById: parsePositions((er as { relationPositionsById?: unknown }).relationPositionsById),
        attributePositionsById: parsePositions((er as { attributePositionsById?: unknown }).attributePositionsById),
      },
      usecase: {
        spec: ucSpec,
        describe: ucDescribe,
        sourceText: parseSource((usecase as { sourceText?: unknown }).sourceText),
        positionsById: parsePositions((usecase as { positionsById?: unknown }).positionsById),
        labelPositionsById: parsePositions((usecase as { labelPositionsById?: unknown }).labelPositionsById),
      },
      sequence: {
        spec: seqSpec,
        describe: seqDescribe,
        sourceText: seqSource,
        positionsById: seqPositionsById,
      },
      renderStyle: parseRenderStyle((data as { renderStyle?: unknown }).renderStyle),
      format: format === 'svg' || format === 'png' ? format : 'png',
      ratio: typeof ratio === 'string' && (CANVAS_RATIOS as readonly string[]).includes(ratio)
        ? ratio as CanvasRatio
        : 'auto',
    }
  } catch {
    return null
  }
}

export function loadWorkbenchDraft(username: string): WorkbenchDraftSnapshot | null {
  try {
    const raw = window.localStorage.getItem(workbenchDraftKey(username))
    if (!raw) return null
    return parseWorkbenchDraft(raw)
  } catch {
    return null
  }
}

export function saveWorkbenchDraft(username: string, snapshot: WorkbenchDraftSnapshot): boolean {
  try {
    if (isEmptyWorkbenchSnapshot(snapshot)) {
      window.localStorage.removeItem(workbenchDraftKey(username))
      return true
    }
    // 只写入约定字段，避免把渠道密钥等额外属性带进 localStorage
    const payload: WorkbenchDraftSnapshot = {
      version: WORKBENCH_DRAFT_VERSION,
      updatedAt: Date.now(),
      diagramKind: snapshot.diagramKind,
      er: {
        spec: snapshot.er.spec,
        describe: snapshot.er.describe,
        sourceText: parseSource(snapshot.er.sourceText),
        positionsById: snapshot.er.positionsById,
        relationPositionsById: snapshot.er.relationPositionsById,
        attributePositionsById: snapshot.er.attributePositionsById,
      },
      usecase: {
        spec: snapshot.usecase.spec,
        describe: snapshot.usecase.describe,
        sourceText: parseSource(snapshot.usecase.sourceText),
        positionsById: snapshot.usecase.positionsById,
        labelPositionsById: snapshot.usecase.labelPositionsById,
      },
      sequence: {
        spec: snapshot.sequence.spec,
        describe: snapshot.sequence.describe,
        sourceText: parseSource(snapshot.sequence.sourceText),
        positionsById: snapshot.sequence.positionsById,
      },
      renderStyle: {
        font: snapshot.renderStyle.font,
        fontSize: snapshot.renderStyle.fontSize,
        lineWidth: snapshot.renderStyle.lineWidth,
      },
      format: snapshot.format,
      ratio: snapshot.ratio,
    }
    window.localStorage.setItem(workbenchDraftKey(username), JSON.stringify(payload))
    return true
  } catch {
    return false
  }
}

export function clearWorkbenchDraft(username: string): void {
  try {
    window.localStorage.removeItem(workbenchDraftKey(username))
  } catch {
    // 隐私模式等忽略
  }
}

export function emptyWorkbenchSnapshot(diagramKind: DiagramKind = 'er'): WorkbenchDraftSnapshot {
  return {
    version: WORKBENCH_DRAFT_VERSION,
    updatedAt: Date.now(),
    diagramKind,
    er: { spec: EMPTY_ER, describe: '' },
    usecase: { spec: structuredClone(EMPTY_USECASE_SPEC), describe: '' },
    sequence: { spec: structuredClone(EMPTY_SEQUENCE_SPEC), describe: '' },
    renderStyle: { ...DEFAULT_RENDER_STYLE },
    format: 'png',
    ratio: 'auto',
  }
}

function parseSource(value: unknown): string {
  return typeof value === 'string' && Array.from(value).length <= DESCRIBE_TEXT_MAX ? value : ''
}
