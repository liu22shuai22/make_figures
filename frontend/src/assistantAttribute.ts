import { newAttr } from './spec'
import type { RenameChoice, RenameDraft, RenamePlan } from './assistantRename'

/** Validate the proposal again at the trust boundary; add only one new ID. */
export function buildAttributePlan(source: RenameDraft, choice: RenameChoice): RenamePlan | null {
  if (!('entities' in source) || !choice || typeof choice.target !== 'string' || typeof choice.newName !== 'string'
      || typeof choice.pk !== 'boolean') return null
  const name = choice.newName.trim()
  if (!name || Array.from(name).length > 24 || name.startsWith('*') || /[\x00-\x1f,，;；]/.test(name)) return null
  const match = /^(entity|relation):(\d+)$/.exec(choice.target)
  if (!match) return null
  const draft = structuredClone(source)
  const owner = (match[1] === 'entity' ? draft.entities : draft.relations)[Number(match[2])]
  if (!owner || owner.name !== choice.oldName || owner.attrs.length >= 12
      || owner.attrs.some(attr => attr.name.trim() === name)
      || (choice.pk && (match[1] === 'relation' || owner.attrs.some(attr => attr.pk)))) return null
  if (match[1] === 'entity' && !choice.pk && !owner.attrs.some(attr => attr.pk) && owner.attrs.length + 2 > 12) return null
  owner.attrs.push(newAttr(name, choice.pk))
  return { source, draft, choice, kind: 'er', operation: 'add_attribute' }
}

export function buildDeleteAttributePlan(source: RenameDraft, choice: RenameChoice): RenamePlan | null {
  if (!('entities' in source) || !choice || typeof choice.target !== 'string' || choice.pk !== false) return null
  const match = /^(entity|relation):(\d+):attr:(\d+)$/.exec(choice.target)
  if (!match) return null
  const draft = structuredClone(source)
  const owner = (match[1] === 'entity' ? draft.entities : draft.relations)[Number(match[2])]
  const index = Number(match[3])
  const attr = owner?.attrs[index]
  if (!owner || owner.name !== choice.owner || !attr || attr.pk || attr.name !== choice.oldName) return null
  owner.attrs.splice(index, 1)
  return { source, draft, choice, kind: 'er', operation: 'delete_attribute' }
}
