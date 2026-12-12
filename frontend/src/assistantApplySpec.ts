import { parseSpec } from './spec'
import { parseUseCaseSpec } from './usecaseSpec'
import { parseSequenceSpec } from './sequenceSpec'
import type { SequenceSpecDraft, SpecDraft, UseCaseSpecDraft } from './types'
import type { EditDraft } from './assistantEdits'

/** Parse skill-agent JSON spec and rebind stable UI ids from the live draft. */
export function draftFromAppliedSpec(
  kind: 'er' | 'usecase' | 'sequence',
  source: EditDraft,
  raw: unknown,
): EditDraft | null {
  if (kind === 'er' && 'entities' in source) {
    const parsed = parseSpec(raw)
    if (!parsed.ok) return null
    return alignErIds(source, parsed.spec)
  }
  if (kind === 'usecase' && 'actors' in source) {
    const parsed = parseUseCaseSpec(raw)
    if (!parsed.ok) return null
    return alignUseCaseIds(source, parsed.spec)
  }
  if (kind === 'sequence' && 'participants' in source) {
    const parsed = parseSequenceSpec(raw)
    if (!parsed.ok) return null
    return alignSequenceIds(source, parsed.spec)
  }
  return null
}

function alignErIds(source: SpecDraft, next: SpecDraft): SpecDraft {
  const entities = next.entities.map((entity, index) => {
    const prev = source.entities[index]
    if (!prev) return entity
    return {
      ...entity,
      id: prev.id,
      attrs: entity.attrs.map((attr, ai) => ({
        ...attr,
        id: prev.attrs[ai]?.id ?? attr.id,
      })),
    }
  })
  const relations = next.relations.map((relation, index) => {
    const prev = source.relations[index]
    if (!prev) return relation
    return {
      ...relation,
      id: prev.id,
      attrs: relation.attrs.map((attr, ai) => ({
        ...attr,
        id: prev.attrs[ai]?.id ?? attr.id,
      })),
    }
  })
  return { ...next, title: next.title || source.title, entities, relations }
}

function alignUseCaseIds(source: UseCaseSpecDraft, next: UseCaseSpecDraft): UseCaseSpecDraft {
  return {
    ...next,
    title: next.title || source.title,
    actors: next.actors.map((actor, index) => ({
      ...actor,
      id: source.actors[index]?.id ?? actor.id,
    })),
    useCases: next.useCases.map((item, index) => ({
      ...item,
      id: source.useCases[index]?.id ?? item.id,
    })),
  }
}

function alignSequenceIds(source: SequenceSpecDraft, next: SequenceSpecDraft): SequenceSpecDraft {
  return {
    ...next,
    title: next.title || source.title,
    participants: next.participants.map((item, index) => ({
      ...item,
      id: source.participants[index]?.id ?? item.id,
    })),
    messages: next.messages.map((item, index) => ({
      ...item,
      id: source.messages[index]?.id ?? item.id,
    })),
  }
}
