import ActorCard from './ActorCard'
import UseCaseCard from './UseCaseCard'
import UseCaseDepCard from './UseCaseDepCard'
import UseCaseLinkCard from './UseCaseLinkCard'
import { useLocale } from '../LocaleContext'
import { USECASE_LIMITS } from '../usecaseSpec'
import type {
  ActorDraft,
  UseCaseDepDraft,
  UseCaseDraft,
  UseCaseLinkDraft,
  UseCaseSpecDraft,
} from '../types'

interface WorkbenchUcEditorProps {
  spec: UseCaseSpecDraft
  locatedId?: string
  onTitleChange: (title: string) => void
  onSystemChange: (system: string) => void
  onActorChange: (actor: ActorDraft) => void
  onActorRemove: (actor: ActorDraft) => void
  onActorAdd: () => void
  onUseCaseChange: (useCase: UseCaseDraft) => void
  onUseCaseRemove: (useCase: UseCaseDraft) => void
  onUseCaseAdd: () => void
  onLinkChange: (link: UseCaseLinkDraft) => void
  onLinkRemove: (link: UseCaseLinkDraft) => void
  onLinkAdd: () => void
  onDepChange: (dep: UseCaseDepDraft) => void
  onDepRemove: (dep: UseCaseDepDraft) => void
  onDepAdd: () => void
}

export default function WorkbenchUcEditor({
  spec,
  locatedId,
  onTitleChange,
  onSystemChange,
  onActorChange,
  onActorRemove,
  onActorAdd,
  onUseCaseChange,
  onUseCaseRemove,
  onUseCaseAdd,
  onLinkChange,
  onLinkRemove,
  onLinkAdd,
  onDepChange,
  onDepRemove,
  onDepAdd,
}: WorkbenchUcEditorProps) {
  const { app: t } = useLocale()

  return (
    <div className="spec-band">
      <label className="field spec-title-field">
        <span className="field-label">{t.titleField}</span>
        <input
          className="input"
          value={spec.title}
          placeholder={t.titlePhUc}
          onChange={(event) => onTitleChange(event.target.value)}
          data-testid="uc-title-input"
        />
      </label>
      <label className="field">
        <span className="field-label">{t.systemField}</span>
        <input
          className="input"
          value={spec.system}
          placeholder={t.systemPh}
          onChange={(event) => onSystemChange(event.target.value)}
          data-testid="uc-system-input"
        />
      </label>

      <div className="section-head">
        <h3>
          {t.actors} <span className="count">{spec.actors.length}</span>
        </h3>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onActorAdd}
          disabled={spec.actors.length >= USECASE_LIMITS.actors}
          data-testid="add-actor"
        >
          {t.addActor}
        </button>
      </div>
      {spec.actors.length === 0 ? (
        <p className="hint spec-empty">{t.emptyActors}</p>
      ) : (
        <div className="card-list">
          {spec.actors.map((actor, index) => (
            <ActorCard
              key={actor.id}
              actor={actor}
              index={index}
              locatedId={locatedId}
              linkCount={spec.links.filter((link) => link.actorId === actor.id).length}
              onChange={onActorChange}
              onRemove={() => onActorRemove(actor)}
            />
          ))}
        </div>
      )}

      <div className="section-head">
        <h3>
          {t.useCases} <span className="count">{spec.useCases.length}</span>
        </h3>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onUseCaseAdd}
          disabled={spec.useCases.length >= USECASE_LIMITS.useCases}
          data-testid="add-usecase"
        >
          {t.addUseCase}
        </button>
      </div>
      {spec.useCases.length === 0 ? (
        <p className="hint spec-empty">{t.emptyUseCases}</p>
      ) : (
        <div className="card-list">
          {spec.useCases.map((item, index) => (
            <UseCaseCard
              key={item.id}
              useCase={item}
              index={index}
              locatedId={locatedId}
              linkCount={spec.links.filter((link) => link.useCaseId === item.id).length}
              onChange={onUseCaseChange}
              onRemove={() => onUseCaseRemove(item)}
            />
          ))}
        </div>
      )}

      <div className="section-head">
        <h3>
          {t.links} <span className="count">{spec.links.length}</span>
        </h3>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onLinkAdd}
          disabled={
            !spec.actors.length ||
            !spec.useCases.length ||
            spec.links.length >= USECASE_LIMITS.links
          }
          title={
            !spec.actors.length || !spec.useCases.length
              ? t.needActorsAndUseCases
              : undefined
          }
          data-testid="add-uclink"
        >
          {t.addLink}
        </button>
      </div>
      {spec.links.length === 0 ? (
        <p className="hint spec-empty">{t.emptyLinks}</p>
      ) : (
        <div className="card-list">
          {spec.links.map((link, index) => (
            <UseCaseLinkCard
              key={link.id}
              link={link}
              index={index}
              locatedId={locatedId}
              actors={spec.actors}
              useCases={spec.useCases}
              onChange={onLinkChange}
              onRemove={() => onLinkRemove(link)}
            />
          ))}
        </div>
      )}

      <div className="section-head">
        <h3>
          {t.deps} <span className="count">{spec.dependencies.length}</span>
        </h3>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onDepAdd}
          disabled={
            spec.useCases.length < 2 ||
            spec.dependencies.length >= USECASE_LIMITS.dependencies
          }
          title={spec.useCases.length < 2 ? t.needTwoUseCases : undefined}
          data-testid="add-ucdep"
        >
          {t.addDep}
        </button>
      </div>
      {spec.dependencies.length === 0 ? (
        <p className="hint spec-empty">{t.emptyDeps}</p>
      ) : (
        <div className="card-list">
          {spec.dependencies.map((dep, index) => (
            <UseCaseDepCard
              key={dep.id}
              dep={dep}
              index={index}
              locatedId={locatedId}
              useCases={spec.useCases}
              onChange={onDepChange}
              onRemove={() => onDepRemove(dep)}
            />
          ))}
        </div>
      )}

      <p className="foot-note">
        {t.ucLimits(
          USECASE_LIMITS.actors,
          USECASE_LIMITS.useCases,
          USECASE_LIMITS.links,
          USECASE_LIMITS.dependencies,
          USECASE_LIMITS.label,
        )}
      </p>
    </div>
  )
}
