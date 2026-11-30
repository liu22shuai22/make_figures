import { newUseCaseLink, newActor, newUseCase } from './usecaseSpec'
import type { RenameChoice, RenameDraft, RenamePlan } from './assistantRename'

export function buildUseCaseLinkPlan(source: RenameDraft, choice: RenameChoice): RenamePlan | null {
  if (!('actors' in source) || !choice || typeof choice.target !== 'string') return null
  const match = /^link:(add|delete):(\d+):(\d+)$/.exec(choice.target)
  if (!match) return null
  const draft = structuredClone(source)
  const actor = draft.actors[Number(match[2])]
  const uc = draft.useCases[Number(match[3])]
  if (!actor || !uc || actor.name !== choice.oldName || uc.name !== choice.newName) return null
  const exists = draft.links.some(l => l.actorId === actor.id && l.useCaseId === uc.id)
  if (match[1] === 'add') {
    if (exists || draft.links.length >= 48) return null
    draft.links.push(newUseCaseLink(actor.id, uc.id))
  } else {
    if (!exists) return null
    draft.links = draft.links.filter(l => !(l.actorId === actor.id && l.useCaseId === uc.id))
    if (!draft.links.length || draft.actors.some(a => !draft.links.some(l => l.actorId === a.id))) return null
    // A dependency-only use case is valid when its component still reaches an actor.
    const reached = new Set(draft.links.map(l => l.useCaseId))
    let changed = true
    while (changed) {
      changed = false
      for (const dep of draft.dependencies) {
        if (reached.has(dep.fromId) || reached.has(dep.toId)) {
          for (const id of [dep.fromId, dep.toId]) if (!reached.has(id)) { reached.add(id); changed = true }
        }
      }
    }
    if (draft.useCases.some(c => !reached.has(c.id))) return null
  }
  return { source, draft, choice, kind: 'usecase', operation: match[1] === 'add' ? 'add_link' : 'delete_link' }
}

export function buildUseCaseNodePlan(source: RenameDraft, choice: RenameChoice): RenamePlan | null {
  if (!('actors' in source) || !choice || typeof choice.target !== 'string' || typeof choice.newName !== 'string') return null
  const match = /^node:(actor|usecase):(\d+)$/.exec(choice.target)
  const name = choice.newName.trim()
  if (!match || !name || Array.from(name).length > 24 || /[\x00-\x1f,，;；]/.test(name)
      || !['primary', 'secondary'].includes(choice.actorKind ?? '')
      || [...source.actors, ...source.useCases].some(n => n.name.trim() === name) || source.links.length >= 48) return null
  const draft = structuredClone(source)
  if (match[1] === 'actor') {
    const peer = draft.useCases[Number(match[2])]
    if (!peer || peer.name !== choice.oldName || draft.actors.length >= 12) return null
    const actor = newActor(name, choice.actorKind)
    draft.actors.push(actor)
    draft.links.push(newUseCaseLink(actor.id, peer.id))
  } else {
    const peer = draft.actors[Number(match[2])]
    if (!peer || peer.name !== choice.oldName || draft.useCases.length >= 24) return null
    const uc = newUseCase(name)
    draft.useCases.push(uc)
    draft.links.push(newUseCaseLink(peer.id, uc.id))
  }
  return { source, draft, choice, kind: 'usecase', operation: match[1] === 'actor' ? 'add_actor' : 'add_usecase' }
}
