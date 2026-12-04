import type { SequenceSpecDraft, SpecDraft, UseCaseSpecDraft } from './types'

export type EditDraft = SpecDraft | UseCaseSpecDraft | SequenceSpecDraft
export interface EditChoice { target: string; oldName: string; newName: string; owner?: string; pk?: boolean; actorKind?: 'primary' | 'secondary' }
export interface EditPlan { source: EditDraft; draft: EditDraft; choice: EditChoice; kind: 'er' | 'usecase' | 'sequence'; operation?: 'add_attribute' | 'delete_attribute' | 'add_link' | 'delete_link' | 'add_actor' | 'add_usecase' }

export function buildRenamePlan(source: EditDraft, choice: EditChoice, kind: 'er' | 'usecase' | 'sequence'): EditPlan | null {
  if (!choice || typeof choice.target !== 'string' || typeof choice.newName !== 'string' || !choice.newName.trim()
      || Array.from(choice.newName).length > 24 || /[\x00-\x1f]/.test(choice.newName) || choice.newName.startsWith('*')) return null
  const match = /^(entity|relation|actor|usecase|participant|message):(\d+)(?::attr:(\d+))?$/.exec(choice.target)
  if (!match) return null
  const draft = structuredClone(source)
  const group = match[1]
  const index = Number(match[2])
  if (kind === 'sequence' && 'participants' in draft) {
    if (match[3] !== undefined) return null
    if (group === 'participant') {
      const target = draft.participants[index]
      if (!target || target.name !== choice.oldName || target.name === choice.newName.trim()) return null
      if (draft.participants.some(item => item !== target && item.name.trim() === choice.newName.trim())) return null
      target.name = choice.newName.trim()
      return { source, draft, choice, kind }
    }
    if (group === 'message') {
      const target = draft.messages[index]
      if (!target || target.label !== choice.oldName || target.label === choice.newName.trim()) return null
      target.label = choice.newName.trim()
      return { source, draft, choice, kind }
    }
    return null
  }
  let list: Array<{ name: string; attrs?: Array<{ name: string }> }>
  if (kind === 'er' && 'entities' in draft && (group === 'entity' || group === 'relation')) {
    list = group === 'entity' ? draft.entities : draft.relations
  } else if (kind === 'usecase' && 'actors' in draft && (group === 'actor' || group === 'usecase') && match[3] === undefined) {
    list = group === 'actor' ? draft.actors : draft.useCases
  } else return null
  const owner = list[index]
  if (!owner) return null
  const target = match[3] !== undefined ? owner.attrs?.[Number(match[3])] : owner
  if (!target || target.name !== choice.oldName || target.name === choice.newName.trim()) return null
  const peers = match[3] !== undefined ? owner.attrs ?? [] : kind === 'usecase' && 'actors' in draft
    ? [...draft.actors, ...draft.useCases] : list
  if (peers.some(item => item !== target && item.name.trim() === choice.newName.trim())) return null
  target.name = choice.newName.trim()
  // All graph references use internal IDs, which are preserved by this clone.
  return { source, draft, choice, kind }
}
