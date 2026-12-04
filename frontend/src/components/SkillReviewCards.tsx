import { reportIsCurrent, reviewTargets, type SkillReport } from '../assistantReview'
import { useLocale } from '../LocaleContext'
import type { AssistantDraft } from './ModelAssistant'

export default function SkillReviewCards({
  report,
  workbench,
  token,
  onLocate,
  onRecheck,
  busy,
}: {
  report: SkillReport
  workbench?: AssistantDraft
  token?: string
  onLocate: (id: string) => void
  onRecheck: () => void
  busy: boolean
}) {
  const { app } = useLocale()
  const a = app.assistant
  const kind = workbench?.diagramKind ?? 'er'
  const current = kind === 'usecase'
    ? workbench?.useCaseSpec
    : kind === 'sequence'
      ? workbench?.sequenceSpec
      : workbench?.spec
  const stale = !workbench || !reportIsCurrent(report, current, kind, workbench.sourceText ?? '', token)

  return (
    <section className="ai-review-panel" aria-label={a.skillReviewAria}>
      {stale ? (
        <p className="ai-review-note" role="status">
          {a.skillReviewStale}
        </p>
      ) : null}
      <div className="ai-skills-actions">
        <button
          type="button"
          className="ai-skills-btn is-primary"
          disabled={busy || !workbench || !token || kind !== report.kind}
          onClick={onRecheck}
        >
          {a.skillRecheck}
        </button>
      </div>
      {!report.findings.length ? <p className="ai-review-hint">{a.skillNoFindings}</p> : null}
      <ul className="ai-review-list">
        {report.findings.map((finding, index) => {
          const targets = reviewTargets(report.source, finding.object)
          return (
            <li key={index} className="ai-review-item is-card">
              <div className="ai-review-item-top">
                <strong>
                  {(finding.disposition === 'issue' ? a.skillIssue : a.skillPending) + ' · ' + finding.object}
                </strong>
              </div>
              <p className="ai-review-message">{finding.message}</p>
              <details className="ai-review-evidence">
                <summary>
                  {finding.evidence_source === 'description' ? a.skillEvidenceDesc : a.skillEvidenceDraft}
                </summary>
                <blockquote>{finding.evidence}</blockquote>
              </details>
              {targets.length === 0 ? (
                <p className="ai-review-hint">{a.skillNoTarget}</p>
              ) : (
                <div className="ai-skills-actions">
                  {targets.map((target) => (
                    <button
                      type="button"
                      className="ai-skills-btn"
                      key={target.id}
                      disabled={stale}
                      onClick={() => {
                        if (!stale) onLocate(target.id)
                      }}
                    >
                      {a.skillLocate(target.label)}
                    </button>
                  ))}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <p className="ai-review-hint">{a.skillReviewFoot}</p>
    </section>
  )
}
