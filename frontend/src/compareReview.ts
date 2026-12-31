import type { CompareKind, CompareOutcome } from './compareGenerate'
import { toJsonSpec } from './spec'
import { toSequenceJson } from './sequenceSpec'
import { toUseCaseJson } from './usecaseSpec'
import type { BusinessModel } from './compareBusiness'

export type ReviewInput = {
  business: BusinessModel
  diagrams: Partial<Record<CompareKind, string[]>>
}

export type Finding = {
  category: 'conflict' | 'missing' | 'uncertain'
  source: string
  reason: string
  evidence: { kind: CompareKind; row: number | null }[]
}

export function evidenceRows(outcome: CompareOutcome): string[] {
  switch (outcome.kind) {
    case 'er': {
      const { entities, relations } = toJsonSpec(outcome.spec)
      return [
        ...entities.map(entity => [entity.name, ...entity.attrs].join(' · ')),
        ...relations.map(relation => {
          const ends = relation.entities.map((name, index) => `${name} (${relation.card[index]})`)
          return [relation.name, ...ends, ...relation.attrs].join(' · ')
        }),
      ]
    }
    case 'usecase': {
      const { actors, useCases, links, dependencies } = toUseCaseJson(outcome.spec)
      return [
        ...actors.map(actor => actor.name),
        ...useCases.map(item => item.name),
        ...links.map(link => `${link.actor} — ${link.useCase}`),
        ...dependencies.map(dep => `${dep.from} → ${dep.to} (${dep.kind})`),
      ]
    }
    case 'sequence': {
      const { participants, messages } = toSequenceJson(outcome.spec)
      return [
        ...participants.map(item => item.name),
        ...messages.map(message => `${message.from} → ${message.to} · ${message.label}`),
      ]
    }
    case 'flow': {
      const { nodes, edges } = outcome.spec
      const names = new Map(nodes.map(node => [node.id, node.label]))
      return [
        ...nodes.map(node => node.label),
        ...edges.map(edge => `${names.get(edge.from)} → ${names.get(edge.to)}${edge.label ? ' · ' + edge.label : ''}`),
      ]
    }
  }
}
