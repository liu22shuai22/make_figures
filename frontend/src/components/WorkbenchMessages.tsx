import SkillReviewCards from './SkillReviewCards'
import ProviderIcon from './ProviderIcon'
import { useLocale } from '../LocaleContext'
import { isChineseLocale } from '../localeStrings'
import type { SkillReport } from '../assistantReview'
import type { AssistantDraft } from './ModelAssistant'
import { hasLayoutConflicts, type Acceptance, type LayoutQuality } from '../generationFeedback'
import type { ProviderPublic } from '../providersApi'
import type { Issue } from '../spec'
import type { RenderResult } from '../types'
import type { UseCaseIssue } from '../usecaseSpec'
import type { Notice, WorkbenchError } from '../workbenchTypes'

type ValidationIssue = Issue | UseCaseIssue

interface WorkbenchMessagesProps {
  error: WorkbenchError | null
  notice: Notice | null
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
  isUseCase: boolean
  activeAcceptance?: { acceptance: Acceptance; report: SkillReport }
  acceptanceCurrent: boolean | undefined
  latestQuality?: LayoutQuality
  activeResult: RenderResult | null
  loading: boolean
  generating: boolean
  token?: string
  reviewWorkbench: AssistantDraft
  channelHintLabel: string
  activeChannel: ProviderPublic | null
  onLocate: (id: string) => void
  onReview: () => void
  onDismissError: () => void
  onDismissNotice: () => void
  onOpenApiPlatform: () => void
  onLogin: () => void
}

export default function WorkbenchMessages({
  error,
  notice,
  errors,
  warnings,
  isUseCase,
  activeAcceptance,
  acceptanceCurrent,
  latestQuality,
  activeResult,
  loading,
  generating,
  token,
  reviewWorkbench,
  channelHintLabel,
  activeChannel,
  onLocate,
  onReview,
  onDismissError,
  onDismissNotice,
  onOpenApiPlatform,
  onLogin,
}: WorkbenchMessagesProps) {
  const { app: t, locale } = useLocale()

  if (!(error || errors.length > 0 || notice || warnings.length > 0 || activeAcceptance || hasLayoutConflicts(latestQuality))) {
    return null
  }

  const acceptanceStatusLabel = !acceptanceCurrent
    ? t.acceptanceStale
    : activeAcceptance?.acceptance.status === 'accepted'
      ? t.acceptanceAccepted
      : activeAcceptance?.acceptance.status === 'rejected_structure'
        ? t.acceptanceRejected
        : t.acceptanceNeedsConfirm

  return (
    <div className="messages">
      {activeAcceptance && (
        <div className="banner" style={{ display: 'block' }} data-testid="acceptance-panel">
          <strong>
            {t.acceptanceTitle} · {acceptanceStatusLabel}
          </strong>
          <p>{isChineseLocale(locale) ? activeAcceptance.acceptance.scope : t.acceptanceScopeEn}</p>
          <SkillReviewCards
            report={activeAcceptance.report}
            token={token}
            busy={loading || generating}
            workbench={reviewWorkbench}
            onLocate={onLocate}
            onRecheck={onReview}
          />
        </div>
      )}
      {hasLayoutConflicts(latestQuality) && (
        <div className="banner banner-error" style={{ display: 'block' }} role="alert" data-testid="layout-feedback">
          <strong>{t.layoutConflictsTitle}</strong>
          <p>
            {t.layoutConflictsLast}
            {t.layoutConflictsMetrics}
            {[latestQuality?.overlaps, latestQuality?.hits, latestQuality?.crossings, latestQuality?.labelConflicts]
              .map((n) => n ?? '—')
              .join(' / ')}
          </p>
          <p>{activeResult ? t.layoutConflictsKeptPreview : t.layoutConflictsNoImage}</p>
        </div>
      )}
      {error && (
        <div
          className={`banner banner-error${error.action === 'channel' ? ' has-channel' : ''}`}
          role="alert"
          data-testid="error-banner"
        >
          <div className="banner-body">
            <strong>{error.title}</strong>
            <p className="banner-text">{error.detail}</p>
            {error.keptPreview && activeResult && (
              <p className="banner-sub">{t.keptPreview}</p>
            )}
            {error.action === 'channel' && (
              <button
                type="button"
                className="banner-channel"
                onClick={onOpenApiPlatform}
                data-testid="error-channel-hint"
              >
                {activeChannel ? (
                  <ProviderIcon id={activeChannel.preset} size={14} className="banner-channel-logo" />
                ) : null}
                <span>{channelHintLabel}</span>
              </button>
            )}
            {error.action === 'login' && (
              <button
                type="button"
                className="btn btn-sm banner-action"
                onClick={onLogin}
                data-testid="error-login-hint"
              >
                {t.goLogin}
              </button>
            )}
          </div>
          <button type="button" className="icon-btn" onClick={onDismissError} aria-label={t.closeError}>
            ×
          </button>
        </div>
      )}

      {!error && errors.length > 0 && (
        <div className="banner banner-warn" data-testid="validation-banner">
          <div className="banner-body">
            <strong>
              {isUseCase ? t.issuesLeft(errors.length) : t.issuesLeftEr(errors.length)}
            </strong>
            <ul className="banner-list">
              {errors.slice(0, 6).map((issue, index) => (
                <li key={index}>{issue.message}</li>
              ))}
            </ul>
            {errors.length > 6 && <p className="banner-sub">{t.issuesMore(errors.length - 6)}</p>}
          </div>
        </div>
      )}

      {errors.length === 0 && warnings.length > 0 && (
        <div className="banner banner-muted">
          <div className="banner-body">
            <strong>
              {isUseCase ? t.warnOkUc(warnings.length) : t.warnOkEr(warnings.length)}
            </strong>
            <ul className="banner-list">
              {warnings.slice(0, 4).map((issue, index) => (
                <li key={index}>{issue.message}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {notice && (
        <div className="banner banner-info" data-testid="notice-banner">
          <div className="banner-body">
            <strong>{notice.title}</strong>
            {notice.items.length > 0 && (
              <ul className="banner-list">
                {notice.items.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            )}
            {notice.action && (
              <button
                type="button"
                className="btn btn-sm banner-action"
                onClick={notice.action.run}
                data-testid="notice-action"
              >
                {notice.action.label}
              </button>
            )}
          </div>
          <button type="button" className="icon-btn" onClick={onDismissNotice} aria-label={t.closeNotice}>
            ×
          </button>
        </div>
      )}
    </div>
  )
}
