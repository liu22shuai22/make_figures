import { useLocale } from '../LocaleContext'
import { SEQUENCE_LIMITS } from '../sequenceSpec'
import type {
  SequenceMessageDraft,
  SequenceMessageType,
  SequenceParticipantDraft,
  SequenceParticipantKind,
  SequenceSpecDraft,
} from '../types'

interface WorkbenchSequenceEditorProps {
  spec: SequenceSpecDraft
  locatedId?: string
  onTitleChange: (title: string) => void
  onParticipantChange: (participant: SequenceParticipantDraft) => void
  onParticipantRemove: (participant: SequenceParticipantDraft) => void
  onParticipantAdd: (kind: SequenceParticipantKind) => void
  onMessageChange: (message: SequenceMessageDraft) => void
  onMessageRemove: (message: SequenceMessageDraft) => void
  onMessageMove: (message: SequenceMessageDraft, delta: number) => void
  onMessageAdd: () => void
}

const MESSAGE_TYPES: { value: SequenceMessageType; labelKey: 'seqTypeSync' | 'seqTypeAsync' | 'seqTypeReturn' }[] = [
  { value: 'sync', labelKey: 'seqTypeSync' },
  { value: 'async', labelKey: 'seqTypeAsync' },
  { value: 'return', labelKey: 'seqTypeReturn' },
]

export default function WorkbenchSequenceEditor({
  spec,
  locatedId,
  onTitleChange,
  onParticipantChange,
  onParticipantRemove,
  onParticipantAdd,
  onMessageChange,
  onMessageRemove,
  onMessageMove,
  onMessageAdd,
}: WorkbenchSequenceEditorProps) {
  const { app: t } = useLocale()
  const participantOptions = spec.participants.map((participant) => ({
    id: participant.id,
    label: participant.name.trim() || participant.id,
  }))

  return (
    <div className="spec-band">
      <label className="field spec-title-field">
        <span className="field-label">{t.titleField}</span>
        <input
          className="input"
          value={spec.title}
          placeholder={t.titlePhSeq}
          onChange={(event) => onTitleChange(event.target.value)}
          data-testid="seq-title-input"
        />
      </label>

      <div className="section-head">
        <h3>
          {t.seqParticipants} <span className="count">{spec.participants.length}</span>
        </h3>
        <div className="section-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onParticipantAdd('actor')}
            disabled={spec.participants.length >= SEQUENCE_LIMITS.participants}
            data-testid="add-seq-actor"
          >
            + {t.seqKindActor}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onParticipantAdd('object')}
            disabled={spec.participants.length >= SEQUENCE_LIMITS.participants}
            data-testid="add-seq-object"
          >
            + {t.seqKindObject}
          </button>
        </div>
      </div>
      {spec.participants.length === 0 ? (
        <p className="hint spec-empty">{t.emptySeqParticipants}</p>
      ) : (
        <div className="card-list">
          {spec.participants.map((participant, index) => (
            <div
              key={participant.id}
              id={`spec-${participant.id}`}
              className={'card' + (locatedId === participant.id ? ' spec-located' : '')}
              data-testid={`seq-participant-${index}`}
            >
              <div className="card-row">
                <label className="field grow">
                  <span className="field-label">{t.form.name}</span>
                  <input
                    className="input"
                    value={participant.name}
                    onChange={(event) => onParticipantChange({ ...participant, name: event.target.value })}
                  />
                </label>
                <label className="field">
                  <span className="field-label">{t.seqParticipantKind}</span>
                  <select
                    className="input"
                    value={participant.kind}
                    onChange={(event) =>
                      onParticipantChange({
                        ...participant,
                        kind: event.target.value as SequenceParticipantKind,
                      })
                    }
                  >
                    <option value="actor">{t.seqKindActor}</option>
                    <option value="object">{t.seqKindObject}</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="icon-btn icon-btn-danger"
                  onClick={() => onParticipantRemove(participant)}
                  title={t.form.delSeqParticipant}
                  aria-label={t.form.delSeqParticipantAria(participant.name || index + 1)}
                >
                  ×
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="section-head">
        <h3>
          {t.seqMessages} <span className="count">{spec.messages.length}</span>
        </h3>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onMessageAdd}
          disabled={spec.participants.length < 2 || spec.messages.length >= SEQUENCE_LIMITS.messages}
          data-testid="add-seq-message"
        >
          {t.addSeqMessage}
        </button>
      </div>
      {spec.participants.length < 2 ? (
        <p className="hint spec-empty">{t.needTwoSeqParticipants}</p>
      ) : spec.messages.length === 0 ? (
        <p className="hint spec-empty">{t.emptySeqMessages}</p>
      ) : (
        <div className="card-list">
          {spec.messages.map((message, index) => (
            <div
              key={message.id}
              id={`spec-${message.id}`}
              className={'card' + (locatedId === message.id ? ' spec-located' : '')}
              data-testid={`seq-message-${index}`}
            >
              <div className="card-row">
                <label className="field">
                  <span className="field-label">{t.seqMessageFrom}</span>
                  <select
                    className="input"
                    value={message.fromId}
                    onChange={(event) => onMessageChange({ ...message, fromId: event.target.value })}
                  >
                    {participantOptions.map((participant) => (
                      <option key={participant.id} value={participant.id}>{participant.label}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">{t.seqMessageTo}</span>
                  <select
                    className="input"
                    value={message.toId}
                    onChange={(event) => onMessageChange({ ...message, toId: event.target.value })}
                  >
                    {participantOptions.map((participant) => (
                      <option key={participant.id} value={participant.id}>{participant.label}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">{t.seqMessageType}</span>
                  <select
                    className="input"
                    value={message.type}
                    onChange={(event) =>
                      onMessageChange({ ...message, type: event.target.value as SequenceMessageType })
                    }
                  >
                    {MESSAGE_TYPES.map((item) => (
                      <option key={item.value} value={item.value}>{t[item.labelKey]}</option>
                    ))}
                  </select>
                </label>
                <label className="field grow">
                  <span className="field-label">{t.seqMessageLabel}</span>
                  <input
                    className="input"
                    value={message.label}
                    placeholder={t.seqMessageLabelPh}
                    onChange={(event) => onMessageChange({ ...message, label: event.target.value })}
                  />
                </label>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => onMessageMove(message, -1)}
                  disabled={index === 0}
                  title={t.form.moveSeqMessageUp}
                  aria-label={t.form.moveSeqMessageUpAria(index + 1)}
                  data-testid={`seq-message-up-${index}`}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => onMessageMove(message, 1)}
                  disabled={index === spec.messages.length - 1}
                  title={t.form.moveSeqMessageDown}
                  aria-label={t.form.moveSeqMessageDownAria(index + 1)}
                  data-testid={`seq-message-down-${index}`}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="icon-btn icon-btn-danger"
                  onClick={() => onMessageRemove(message)}
                  title={t.form.delSeqMessage}
                  aria-label={t.form.delSeqMessageAria(index + 1)}
                >
                  ×
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
