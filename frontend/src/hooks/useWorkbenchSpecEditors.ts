import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { AppCopy } from '../appLocale'
import { newEntity, newRelation, uniqueName } from '../spec'
import {
  newSequenceMessage,
  newSequenceParticipant,
} from '../sequenceSpec'
import {
  newActor,
  newUseCase,
  newUseCaseDep,
  newUseCaseLink,
  uniqueName as uniqueUseCaseName,
} from '../usecaseSpec'
import type {
  ActorDraft,
  EntityDraft,
  RelationDraft,
  SequenceMessageDraft,
  SequenceParticipantDraft,
  SequenceParticipantKind,
  SequenceSpecDraft,
  SpecDraft,
  UseCaseDepDraft,
  UseCaseDraft,
  UseCaseLinkDraft,
  UseCaseSpecDraft,
  DiagramPositions,
} from '../types'

interface BusyRefs {
  generatingRef: MutableRefObject<boolean>
  submitting: MutableRefObject<boolean>
}

interface Args {
  spec: SpecDraft
  setSpec: Dispatch<SetStateAction<SpecDraft>>
  ucSpec: UseCaseSpecDraft
  setUcSpec: Dispatch<SetStateAction<UseCaseSpecDraft>>
  seqSpec: SequenceSpecDraft
  setSeqSpec: Dispatch<SetStateAction<SequenceSpecDraft>>
  setUcPositionsById: Dispatch<SetStateAction<DiagramPositions | undefined>>
  copy: MutableRefObject<AppCopy>
  busy: BusyRefs
}

/** 工作台三种图的草稿增删改；确认弹窗与占用校验集中在此 */
export function useWorkbenchSpecEditors({
  spec,
  setSpec,
  ucSpec,
  setUcSpec,
  seqSpec,
  setSeqSpec,
  setUcPositionsById,
  copy,
  busy,
}: Args) {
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
    if (busy.generatingRef.current || busy.submitting.current) return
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
    if (busy.generatingRef.current || busy.submitting.current) return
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
    if (busy.generatingRef.current || busy.submitting.current) return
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

  return {
    replaceEntity,
    replaceRelation,
    replaceActor,
    replaceUseCase,
    replaceUseCaseLink,
    addActor,
    removeActor,
    addUseCaseItem,
    removeUseCaseItem,
    addUseCaseLinkItem,
    removeUseCaseLinkItem,
    replaceUseCaseDep,
    addUseCaseDepItem,
    removeUseCaseDepItem,
    addEntity,
    removeEntity,
    addRelation,
    removeRelation,
    replaceSeqParticipant,
    replaceSeqMessage,
    addSeqParticipant,
    removeSeqParticipant,
    addSeqMessage,
    removeSeqMessage,
  }
}
