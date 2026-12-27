import type { ChangeEvent } from 'react'
import type { CanvasRatio, DiagramKind } from '../types'
import CanvasRatioSelect from './CanvasRatioSelect'
import { useLocale } from '../LocaleContext'
import { errorSuggestsLogin } from '../loginErrorHint'
import { DESCRIBE_LIMIT, DESCRIBE_TEXT_MAX } from '../limits'

export { DESCRIBE_LIMIT, DESCRIBE_TEXT_MAX }

interface DescribeBoxProps {
  text: string
  onTextChange: (value: string) => void
  onGenerate: () => void
  generating: boolean
  rendering: boolean
  replacing: boolean
  ratio: CanvasRatio
  onRatioChange: (ratio: CanvasRatio) => void
  error: string | null
  channelLabel?: string | null
  onOpenChannel?: () => void
  onLoadSample?: () => void
  sampleLabel?: string
  loggedIn?: boolean
  onLogin?: () => void
  diagramKind?: DiagramKind
  generateDisabledReason?: string | null
}

export default function DescribeBox({
  text,
  onTextChange,
  onGenerate,
  generating,
  rendering,
  replacing,
  ratio,
  onRatioChange,
  error,
  channelLabel,
  onOpenChannel,
  onLoadSample,
  sampleLabel,
  loggedIn = true,
  onLogin,
  diagramKind = 'er',
  generateDisabledReason = null,
}: DescribeBoxProps) {
  const { app } = useLocale()
  const d = app.describe
  const length = Array.from(text.trim()).length
  const empty = length === 0
  const overLimit = length > DESCRIBE_LIMIT
  const isUseCase = diagramKind === 'usecase'
  const isSequence = diagramKind === 'sequence'
  const starters = isSequence
    ? [
        { id: 'login', label: d.starterLogin, text: d.starterTextSeqLogin },
        { id: 'borrow', label: d.starterLib, text: d.starterTextSeqBorrow },
        { id: 'pay', label: d.starterShop, text: d.starterTextSeqPay },
      ]
    : isUseCase
      ? [
          { id: 'library', label: d.starterLib, text: d.starterTextUcLibrary },
          { id: 'ticket', label: d.starterTicket, text: d.starterTextUcTicket },
          { id: 'campus', label: d.starterCampus, text: d.starterTextUcCampus },
        ]
      : [
          { id: 'library', label: d.starterLib, text: d.starterTextErLibrary },
          { id: 'shop', label: d.starterShop, text: d.starterTextErShop },
          { id: 'hr', label: d.starterHr, text: d.starterTextErHr },
        ]

  const busy = generating || rendering
  const phaseLabel = rendering ? d.phaseLayout : generating ? d.phaseGen : null
  const generateBlocked = Boolean(generateDisabledReason)
  const title = isSequence ? d.titleSeq : isUseCase ? d.titleUc : d.titleEr
  const placeholder = replacing
    ? isSequence
      ? d.phNextSeq
      : isUseCase
        ? d.phNextUc
        : d.phNextEr
    : isSequence
      ? d.phSeq
      : isUseCase
        ? d.phUc
        : d.phEr
  const sample = sampleLabel || (isSequence ? app.sampleSeq : isUseCase ? app.sampleUc : app.sampleEr)
  const genTitle = empty
    ? d.writeFirst
    : overLimit
      ? d.overLimit
      : generateDisabledReason
        ? generateDisabledReason
        : !loggedIn
          ? d.loginToGen
          : replacing
            ? d.replaceDraft
            : isSequence
              ? d.genSeqSpec
              : isUseCase
                ? d.genUcSpec
                : d.genErAuto
  const genLabel = !loggedIn && !generateBlocked
    ? d.loginThenGen
    : replacing
      ? isSequence
        ? d.genReplaceSeq
        : isUseCase
          ? d.genReplaceUc
          : d.genReplaceEr
      : isSequence
        ? d.genSeq
        : isUseCase
          ? d.genUc
          : d.genEr

  return (
    <section className={`describe${busy ? ' is-busy' : ''}`} aria-labelledby="describe-title" aria-busy={busy}>
      <div className="describe-head">
        <h3 id="describe-title">{title}</h3>
        {phaseLabel ? (
          <span className="describe-status" data-testid="describe-status">
            <span className="spinner spinner-sm spinner-accent" aria-hidden="true" />
            <span>
              <strong>{phaseLabel}</strong>
              {generating && !rendering ? d.complexWait : ''}
            </span>
          </span>
        ) : !loggedIn && onLogin ? (
          <button type="button" className="describe-login" onClick={onLogin} data-testid="describe-login">
            {d.notLogged}
          </button>
        ) : (
          channelLabel &&
          onOpenChannel && (
            <button type="button" className="describe-channel" onClick={onOpenChannel}>
              {channelLabel}
            </button>
          )
        )}
      </div>

      <textarea
        className="textarea"
        rows={5}
        value={text}
        placeholder={placeholder}
        onChange={(event: ChangeEvent<HTMLTextAreaElement>) => onTextChange(event.target.value)}
        aria-describedby="describe-counter"
        data-testid="describe-input"
        disabled={busy}
      />

      {!replacing && empty && (
        <div className="describe-starters">
          <span>{d.tryExample}</span>
          {starters.map((starter) => (
            <button
              key={starter.id}
              type="button"
              className="starter"
              onClick={() => onTextChange(starter.text)}
              data-testid={`starter-${starter.id}`}
            >
              {starter.label}
            </button>
          ))}
          {onLoadSample && (
            <button
              type="button"
              className="starter starter-sample"
              onClick={onLoadSample}
              disabled={generating || rendering}
              data-testid="load-sample"
            >
              {sample}
            </button>
          )}
        </div>
      )}

      <div className="describe-foot">
        <span
          id="describe-counter"
          className={`counter${overLimit ? ' is-over' : ''}`}
          data-testid="describe-counter"
        >
          {length} / {DESCRIBE_LIMIT} {d.chars}
        </span>
        <CanvasRatioSelect ratio={ratio} onChange={onRatioChange} disabled={busy || generateBlocked} />
        <button
          type="button"
          className={busy ? 'btn btn-primary is-busy' : replacing ? 'btn btn-generate' : 'btn btn-primary'}
          onClick={onGenerate}
          disabled={busy || empty || overLimit}
          title={genTitle}
          data-testid="generate"
          aria-busy={busy}
        >
          {busy ? (
            <>
              <span className="spinner spinner-sm" aria-hidden="true" />
              {rendering ? app.busyLayoutEllipsis : app.busyGenerateEllipsis}
            </>
          ) : (
            genLabel
          )}
        </button>
      </div>

      {error && (
        <p className="field-error" role="alert" data-testid="describe-error">
          {error}
          {onLogin && errorSuggestsLogin(error, app) && (
            <>
              {' '}
              <button type="button" className="link-btn" onClick={onLogin}>
                {app.goLogin}
              </button>
            </>
          )}
        </p>
      )}
    </section>
  )
}
