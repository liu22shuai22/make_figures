import type {
  DiagramKind,
  DiagramPositions,
  SequenceJsonSpec,
  SequenceMessageDraft,
  SequenceMessageType,
  SequenceParticipantDraft,
  SequenceParticipantKind,
  SequenceSpecDraft,
} from './types'

export const SEQUENCE_LIMITS = {
  participants: 12,
  messages: 36,
  label: 24,
} as const

let seq = 0
const uid = (prefix: string) => `${prefix}-${++seq}`

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const toText = (value: unknown): string => {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function parseParticipantKind(value: unknown): SequenceParticipantKind {
  const raw = toText(value).toLowerCase()
  if (raw === 'actor' || raw === '角色' || raw === '用户' || raw === '人' || raw === '参与者') return 'actor'
  return 'object'
}

function parseMessageType(value: unknown): SequenceMessageType {
  const raw = toText(value).toLowerCase()
  if (raw === 'async' || raw === '异步' || raw === 'signal') return 'async'
  if (raw === 'return' || raw === '返回' || raw === 'reply' || raw === 'response') return 'return'
  return 'sync'
}

export const EMPTY_SEQUENCE_SPEC: SequenceSpecDraft = {
  title: '',
  participants: [],
  messages: [],
}

export const newSequenceParticipant = (
  name: string,
  kind: SequenceParticipantKind = 'object',
  id?: string,
): SequenceParticipantDraft => ({
  id: id || uid('seqp'),
  name,
  kind,
})

export const newSequenceMessage = (
  fromId: string,
  toId: string,
  label: string,
  type: SequenceMessageType = 'sync',
): SequenceMessageDraft => ({
  id: uid('seqm'),
  fromId,
  toId,
  label,
  type,
})

const SEQ_COORD_LIMIT = 48

function parseNamedPositions(
  raw: unknown,
  nodes: SequenceParticipantDraft[],
): DiagramPositions | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !nodes.length) return undefined
  const source = raw as Record<string, unknown>
  const byName = new Map(nodes.map((node) => [node.name.trim(), node.id]))
  if (Object.keys(source).length !== nodes.length) return undefined
  const positions: DiagramPositions = {}
  for (const [name, point] of Object.entries(source)) {
    const id = byName.get(name)
    if (!id || !Array.isArray(point) || point.length !== 2) return undefined
    if (!point.every((value) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= SEQ_COORD_LIMIT)) {
      return undefined
    }
    positions[id] = [point[0], point[1]]
  }
  return positions
}

type ParseOutcome =
  | { ok: true; spec: SequenceSpecDraft; notices: string[]; positionsById?: DiagramPositions }
  | { ok: false; error: string }

export function detectSequenceKind(raw: unknown): DiagramKind | undefined {
  if (!isObject(raw)) return undefined
  if (raw.kind === 'sequence') return 'sequence'
  if (Array.isArray(raw.participants) && Array.isArray(raw.messages)) return 'sequence'
  return undefined
}

export function parseSequenceSpec(raw: unknown): ParseOutcome {
  if (!isObject(raw)) {
    return {
      ok: false,
      error: 'JSON 顶层必须是对象，形如 { "title": "…", "participants": [...], "messages": [...] }。',
    }
  }

  const notices: string[] = []
  const participantsRaw = raw.participants ?? raw.lifelines
  const messagesRaw = raw.messages
  if (!Array.isArray(participantsRaw)) {
    return { ok: false, error: '缺少 participants 数组。' }
  }
  if (!Array.isArray(messagesRaw)) {
    return { ok: false, error: '缺少 messages 数组。' }
  }

  const participants: SequenceParticipantDraft[] = []
  const byId = new Map<string, string>()
  const byName = new Map<string, string>()
  for (const item of participantsRaw) {
    if (!isObject(item) && typeof item !== 'string' && typeof item !== 'number') {
      notices.push('忽略了无法识别的参与者条目。')
      continue
    }
    const name = isObject(item) ? toText(item.name ?? item.label) : toText(item)
    let id = isObject(item) ? toText(item.id ?? item.key) : ''
    const kind = isObject(item) ? parseParticipantKind(item.kind ?? item.type) : 'object'
    if (!name) continue
    const clipped = Array.from(name).slice(0, SEQUENCE_LIMITS.label).join('')
    if (!id) id = uid('seqp')
    if (byId.has(id)) {
      notices.push(`参与者 id「${id}」重复，已去重。`)
      continue
    }
    if (byName.has(clipped)) {
      notices.push(`参与者「${clipped}」重复，已去重。`)
      continue
    }
    const participant = newSequenceParticipant(clipped, kind, id)
    participants.push(participant)
    byId.set(id, participant.id)
    byName.set(clipped, participant.id)
  }

  if (participants.length < 2) {
    return { ok: false, error: '时序图至少需要 2 个参与者。' }
  }
  if (participants.length > SEQUENCE_LIMITS.participants) {
    return { ok: false, error: `参与者最多 ${SEQUENCE_LIMITS.participants} 个。` }
  }

  const messages: SequenceMessageDraft[] = []
  for (const item of messagesRaw) {
    let fromRef = ''
    let toRef = ''
    let label = ''
    let type: SequenceMessageType = 'sync'
    if (isObject(item)) {
      fromRef = toText(item.from ?? item.source ?? item.sender)
      toRef = toText(item.to ?? item.target ?? item.receiver)
      label = toText(item.label ?? item.name ?? item.text)
      type = parseMessageType(item.type ?? item.kind)
    } else if (Array.isArray(item) && item.length >= 2) {
      fromRef = toText(item[0])
      toRef = toText(item[1])
      label = item.length >= 3 ? toText(item[2]) : ''
      type = item.length >= 4 ? parseMessageType(item[3]) : 'sync'
    } else {
      notices.push('忽略了无法识别的消息条目。')
      continue
    }
    const fromId = byId.get(fromRef) || byName.get(fromRef)
    const toId = byId.get(toRef) || byName.get(toRef)
    if (!fromId || !toId) {
      notices.push(`消息引用了不存在的参与者「${fromRef || '?'}」→「${toRef || '?'}」。`)
      continue
    }
    if (!label) {
      notices.push('忽略了缺少标签的消息。')
      continue
    }
    messages.push(
      newSequenceMessage(fromId, toId, Array.from(label).slice(0, SEQUENCE_LIMITS.label).join(''), type),
    )
  }

  if (!messages.length) return { ok: false, error: 'messages 为空，请至少保留一条消息。' }
  if (messages.length > SEQUENCE_LIMITS.messages) {
    return { ok: false, error: `消息最多 ${SEQUENCE_LIMITS.messages} 条。` }
  }

  const title = toText(raw.title) || '时序图'
  const positionsById = parseNamedPositions(raw.positions, participants)
  if (raw.positions !== undefined && !positionsById) {
    notices.push('布局坐标无效或与当前参与者不一致，将使用自动排版。')
  }
  return {
    ok: true,
    notices,
    spec: {
      title: Array.from(title).slice(0, SEQUENCE_LIMITS.label).join(''),
      participants,
      messages,
    },
    positionsById,
  }
}

export function toSequenceJson(
  draft: SequenceSpecDraft,
  positions?: DiagramPositions,
): SequenceJsonSpec {
  const nameById = new Map(
    draft.participants.map((participant) => [participant.id, participant.name.trim()]),
  )
  const payload: SequenceJsonSpec = {
    kind: 'sequence',
    title: draft.title.trim() || '时序图',
    participants: draft.participants.map((participant) => ({
      name: participant.name.trim(),
      kind: participant.kind,
    })),
    messages: draft.messages.map((message) => ({
      from: nameById.get(message.fromId) || message.fromId,
      to: nameById.get(message.toId) || message.toId,
      label: message.label.trim(),
      type: message.type,
    })),
  }
  if (positions && Object.keys(positions).length) payload.positions = positions
  return payload
}

export interface SequenceIssue {
  level: 'error' | 'warn'
  message: string
  targetId?: string
}

export function validateSequenceSpec(spec: SequenceSpecDraft): SequenceIssue[] {
  const issues: SequenceIssue[] = []
  if (spec.participants.length < 2) {
    issues.push({ level: 'error', message: '至少需要 2 个参与者。' })
  }
  if (!spec.messages.length) {
    issues.push({ level: 'error', message: '至少需要 1 条消息。' })
  }
  if (spec.participants.length > SEQUENCE_LIMITS.participants) {
    issues.push({ level: 'error', message: `参与者最多 ${SEQUENCE_LIMITS.participants} 个。` })
  }
  if (spec.messages.length > SEQUENCE_LIMITS.messages) {
    issues.push({ level: 'error', message: `消息最多 ${SEQUENCE_LIMITS.messages} 条。` })
  }
  const ids = new Set(spec.participants.map((participant) => participant.id))
  const touched = new Set<string>()
  for (const message of spec.messages) {
    if (!ids.has(message.fromId) || !ids.has(message.toId)) {
      issues.push({ level: 'error', message: '存在引用无效参与者的消息。', targetId: message.id })
      continue
    }
    if (!message.label.trim()) {
      issues.push({ level: 'error', message: '消息标签不能为空。', targetId: message.id })
    }
    touched.add(message.fromId)
    touched.add(message.toId)
  }
  const participantNames = new Set<string>()
  for (const participant of spec.participants) {
    const name = participant.name.trim()
    if (!name) {
      issues.push({ level: 'error', message: '参与者名称不能为空。', targetId: participant.id })
    } else if (participantNames.has(name)) {
      issues.push({ level: 'error', message: `参与者名称「${name}」重复。`, targetId: participant.id })
    }
    participantNames.add(name)
    if (!touched.has(participant.id) && spec.messages.length) {
      issues.push({ level: 'error', message: `参与者「${participant.name || participant.id}」没有任何消息。`, targetId: participant.id })
    }
  }
  return issues
}

export function signatureOfSequence(spec: SequenceSpecDraft, positions?: DiagramPositions): string {
  return JSON.stringify(toSequenceJson(spec, positions))
}

/**
 * 按拖拽后的 y 重排消息。ys 为当前布局中各消息中心 y（index 对应 messages 下标）。
 * 顺序未变时返回 null。
 */
export function reorderMessagesByY(
  messages: SequenceMessageDraft[],
  ys: ReadonlyArray<{ index: number; y: number }>,
  movedIndex: number,
  nextY: number,
): SequenceMessageDraft[] | null {
  if (
    movedIndex < 0
    || movedIndex >= messages.length
    || ys.length !== messages.length
    || ys.some((item) => item.index < 0 || item.index >= messages.length)
  ) {
    return null
  }
  const ranked = ys
    .map((item) => ({
      index: item.index,
      y: item.index === movedIndex ? nextY : item.y,
    }))
    .sort((a, b) => a.y - b.y || a.index - b.index)
  const nextOrder = ranked.map((item) => item.index)
  if (nextOrder.every((index, order) => index === order)) return null
  return nextOrder.map((index) => messages[index])
}
