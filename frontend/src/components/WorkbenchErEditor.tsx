import EntityCard from './EntityCard'
import RelationCard from './RelationCard'
import { useLocale } from '../LocaleContext'
import { LIMITS } from '../spec'
import type { EntityDraft, RelationDraft, SpecDraft } from '../types'

interface WorkbenchErEditorProps {
  spec: SpecDraft
  locatedId?: string
  onTitleChange: (title: string) => void
  onEntityChange: (entity: EntityDraft) => void
  onEntityRemove: (entity: EntityDraft) => void
  onEntityAdd: () => void
  onRelationChange: (relation: RelationDraft) => void
  onRelationRemove: (relation: RelationDraft) => void
  onRelationAdd: () => void
}

export default function WorkbenchErEditor({
  spec,
  locatedId,
  onTitleChange,
  onEntityChange,
  onEntityRemove,
  onEntityAdd,
  onRelationChange,
  onRelationRemove,
  onRelationAdd,
}: WorkbenchErEditorProps) {
  const { app: t } = useLocale()

  return (
    <div className="spec-band">
      <label className="field spec-title-field">
        <span className="field-label">{t.titleField}</span>
        <input
          className="input"
          value={spec.title}
          placeholder={t.titlePhEr}
          onChange={(event) => onTitleChange(event.target.value)}
          data-testid="title-input"
        />
      </label>

      <div className="section-head">
        <h3>
          {t.entities} <span className="count">{spec.entities.length}</span>
        </h3>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onEntityAdd}
          disabled={spec.entities.length >= LIMITS.entities}
          data-testid="add-entity"
        >
          {t.addEntity}
        </button>
      </div>

      {spec.entities.length === 0 ? (
        <p className="hint spec-empty">{t.emptyEntities}</p>
      ) : (
        <div className="card-list">
          {spec.entities.map((entity, index) => (
            <EntityCard
              key={entity.id}
              entity={entity}
              index={index}
              locatedId={locatedId}
              relationCount={
                spec.relations.filter((relation) =>
                  relation.ends.some((end) => end.entityId === entity.id),
                ).length
              }
              onChange={onEntityChange}
              onRemove={() => onEntityRemove(entity)}
            />
          ))}
        </div>
      )}

      <div className="section-head">
        <h3>
          {t.relations} <span className="count">{spec.relations.length}</span>
        </h3>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onRelationAdd}
          disabled={spec.entities.length < 2 || spec.relations.length >= LIMITS.relations}
          title={spec.entities.length < 2 ? t.needTwoEntities : undefined}
          data-testid="add-relation"
        >
          {t.addRelation}
        </button>
      </div>

      {spec.relations.length === 0 ? (
        <p className="hint spec-empty">
          {spec.entities.length < 2 ? t.emptyRelationsNeedEntities : t.emptyRelations}
        </p>
      ) : (
        <div className="card-list">
          {spec.relations.map((relation, index) => (
            <RelationCard
              key={relation.id}
              relation={relation}
              index={index}
              locatedId={locatedId}
              entities={spec.entities}
              onChange={onRelationChange}
              onRemove={() => onRelationRemove(relation)}
            />
          ))}
        </div>
      )}

      <p className="foot-note">
        {t.erLimits(LIMITS.entities, LIMITS.relations, LIMITS.attrs, LIMITS.label)}
      </p>
    </div>
  )
}
