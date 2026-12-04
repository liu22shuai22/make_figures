import DescribeBox from './DescribeBox'
import SpecSearch from './SpecSearch'
import UseCaseReviewPanel from './UseCaseReviewPanel'
import WorkbenchErEditor from './WorkbenchErEditor'
import WorkbenchSequenceEditor from './WorkbenchSequenceEditor'
import WorkbenchUcEditor from './WorkbenchUcEditor'
import { useLocale } from '../LocaleContext'
import type { ProviderPublic } from '../providersApi'
import type {
  ActorDraft,
  CanvasRatio,
  DiagramKind,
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
} from '../types'
import type { DraftReview } from '../workbenchTypes'

interface WorkbenchEditorPanelProps {
  isUseCase: boolean
  isSequence: boolean
  diagramKind: DiagramKind
  emptyDraft: boolean
  activeManualOpen: boolean
  spec: SpecDraft
  ucSpec: UseCaseSpecDraft
  seqSpec: SequenceSpecDraft
  describe: string
  ucDescribe: string
  seqDescribe: string
  describeError: string | null
  ucDescribeError: string | null
  seqDescribeError: string | null
  generating: boolean
  loading: boolean
  ratio: CanvasRatio
  loggedIn: boolean
  username: string | null
  draftHint: string | null
  locatedId?: string
  token?: string
  errorsCount: number
  ucReview: DraftReview | null
  activeChannel: ProviderPublic | null
  onImportClick: () => void
  onExport: () => void
  onClearLocalDraft: () => void
  onLocate: (id: string) => void
  onDescribeChange: (value: string) => void
  onGenerate: () => void
  onRatioChange: (ratio: CanvasRatio) => void
  onOpenChannel: () => void
  onLoadSample: () => void
  onLogin: () => void
  onOpenManual: () => void
  onUseCaseReview: () => void
  onErTitleChange: (title: string) => void
  onEntityChange: (entity: EntityDraft) => void
  onEntityRemove: (entity: EntityDraft) => void
  onEntityAdd: () => void
  onRelationChange: (relation: RelationDraft) => void
  onRelationRemove: (relation: RelationDraft) => void
  onRelationAdd: () => void
  onUcTitleChange: (title: string) => void
  onUcSystemChange: (system: string) => void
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
  onSeqTitleChange: (title: string) => void
  onSeqParticipantChange: (participant: SequenceParticipantDraft) => void
  onSeqParticipantRemove: (participant: SequenceParticipantDraft) => void
  onSeqParticipantAdd: (kind: SequenceParticipantKind) => void
  onSeqMessageChange: (message: SequenceMessageDraft) => void
  onSeqMessageRemove: (message: SequenceMessageDraft) => void
  onSeqMessageAdd: () => void
}

export default function WorkbenchEditorPanel(props: WorkbenchEditorPanelProps) {
  const { app: t } = useLocale()
  const {
    isUseCase,
    isSequence,
    diagramKind,
    emptyDraft,
    activeManualOpen,
    spec,
    ucSpec,
    seqSpec,
    describe,
    ucDescribe,
    seqDescribe,
    describeError,
    ucDescribeError,
    seqDescribeError,
    generating,
    loading,
    ratio,
    loggedIn,
    username,
    draftHint,
    locatedId,
    token,
    errorsCount,
    ucReview,
    activeChannel,
    onImportClick,
    onExport,
    onClearLocalDraft,
    onLocate,
    onDescribeChange,
    onGenerate,
    onRatioChange,
    onOpenChannel,
    onLoadSample,
    onLogin,
    onOpenManual,
    onUseCaseReview,
    onErTitleChange,
    onEntityChange,
    onEntityRemove,
    onEntityAdd,
    onRelationChange,
    onRelationRemove,
    onRelationAdd,
    onUcTitleChange,
    onUcSystemChange,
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
    onSeqTitleChange,
    onSeqParticipantChange,
    onSeqParticipantRemove,
    onSeqParticipantAdd,
    onSeqMessageChange,
    onSeqMessageRemove,
    onSeqMessageAdd,
  } = props

  const cold = emptyDraft && !activeManualOpen
  const describeText = isSequence ? seqDescribe : isUseCase ? ucDescribe : describe
  const describeErr = isSequence ? seqDescribeError : isUseCase ? ucDescribeError : describeError
  const sampleLabel = isSequence ? t.sampleSeq : isUseCase ? t.sampleUc : t.sampleEr
  const openManual = isSequence ? t.openManualSeq : isUseCase ? t.openManualUc : t.openManualEr
  const countLabel = isSequence
    ? t.countSeq(seqSpec.participants.length, seqSpec.messages.length)
    : isUseCase
      ? t.countUc(ucSpec.actors.length, ucSpec.useCases.length, ucSpec.links.length)
      : t.countEr(spec.entities.length, spec.relations.length)

  return (
    <section className={`panel editor${cold ? ' is-cold' : ''}`}>
      <div className="panel-head">
        <h2>{cold ? t.panelStart : t.panelSpec}</h2>
        {!cold && <span className="muted">{countLabel}</span>}
        <div className="panel-tools">
          <button
            type="button"
            className="link-btn"
            onClick={onImportClick}
            data-testid="import-json"
          >
            {t.importJson}
          </button>
          {!cold && (
            <>
              <span className="tool-sep" aria-hidden="true">
                |
              </span>
              <button
                type="button"
                className="link-btn"
                onClick={onExport}
                disabled={emptyDraft}
                data-testid="export-json"
              >
                {t.exportJson}
              </button>
              {username ? (
                <>
                  <span className="tool-sep" aria-hidden="true">
                    |
                  </span>
                  <button
                    type="button"
                    className="link-btn"
                    onClick={onClearLocalDraft}
                    data-testid="clear-local-draft"
                  >
                    {t.clearLocalDraft}
                  </button>
                  {draftHint ? (
                    <span className="muted draft-hint" data-testid="draft-hint">
                      {draftHint}
                    </span>
                  ) : null}
                </>
              ) : null}
              {!isUseCase && !isSequence && <SpecSearch spec={spec} onSelect={onLocate} />}
            </>
          )}
        </div>
      </div>

      <div className="panel-body">
        <DescribeBox
          text={describeText}
          onTextChange={onDescribeChange}
          onGenerate={onGenerate}
          generating={generating}
          rendering={loading}
          replacing={!emptyDraft}
          ratio={ratio}
          onRatioChange={onRatioChange}
          error={describeErr}
          channelLabel={
            isUseCase || isSequence
              ? null
              : activeChannel?.ready
                ? t.channelGenReady(activeChannel.name)
                : activeChannel
                  ? t.channelGenWarn(activeChannel.name)
                  : null
          }
          onOpenChannel={onOpenChannel}
          onLoadSample={onLoadSample}
          sampleLabel={sampleLabel}
          loggedIn={loggedIn}
          onLogin={onLogin}
          diagramKind={diagramKind}
        />

        {isUseCase && ucReview && (
          <UseCaseReviewPanel
            outcome={ucReview.outcome}
            outdated={ucReview.draft !== ucSpec}
            canReview={!!token && !generating && errorsCount === 0}
            onReview={onUseCaseReview}
          />
        )}

        {cold ? (
          <div className="cold-manual">
            <button
              type="button"
              className="link-btn"
              onClick={onOpenManual}
              data-testid="open-manual-edit"
            >
              {openManual}
            </button>
          </div>
        ) : isSequence ? (
          <WorkbenchSequenceEditor
            spec={seqSpec}
            locatedId={locatedId}
            onTitleChange={onSeqTitleChange}
            onParticipantChange={onSeqParticipantChange}
            onParticipantRemove={onSeqParticipantRemove}
            onParticipantAdd={onSeqParticipantAdd}
            onMessageChange={onSeqMessageChange}
            onMessageRemove={onSeqMessageRemove}
            onMessageAdd={onSeqMessageAdd}
          />
        ) : isUseCase ? (
          <WorkbenchUcEditor
            spec={ucSpec}
            locatedId={locatedId}
            onTitleChange={onUcTitleChange}
            onSystemChange={onUcSystemChange}
            onActorChange={onActorChange}
            onActorRemove={onActorRemove}
            onActorAdd={onActorAdd}
            onUseCaseChange={onUseCaseChange}
            onUseCaseRemove={onUseCaseRemove}
            onUseCaseAdd={onUseCaseAdd}
            onLinkChange={onLinkChange}
            onLinkRemove={onLinkRemove}
            onLinkAdd={onLinkAdd}
            onDepChange={onDepChange}
            onDepRemove={onDepRemove}
            onDepAdd={onDepAdd}
          />
        ) : (
          <WorkbenchErEditor
            spec={spec}
            locatedId={locatedId}
            onTitleChange={onErTitleChange}
            onEntityChange={onEntityChange}
            onEntityRemove={onEntityRemove}
            onEntityAdd={onEntityAdd}
            onRelationChange={onRelationChange}
            onRelationRemove={onRelationRemove}
            onRelationAdd={onRelationAdd}
          />
        )}
      </div>
    </section>
  )
}
