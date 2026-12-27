import { useEffect, useRef, useState } from 'react'
import { generateCompareKind, type CompareKind, type CompareOutcome } from '../compareGenerate'
import { useLocale } from '../LocaleContext'
import type { CompareAdoptBundle, DiagramKind } from '../types'
import type { FlowSpec } from '../flowSpec'
import FlowCompareSvg from './FlowCompareSvg'
import { DESCRIBE_TEXT_MAX } from '../limits'

const KINDS: CompareKind[] = ['er', 'usecase', 'sequence', 'flow']

type Cell = {
  phase: 'idle' | 'generating' | 'rendering' | 'ready' | 'error'
  error?: string
  imageUrl?: string
  flow?: FlowSpec
}

const emptyCells = (): Record<CompareKind, Cell> => ({
  er: { phase: 'idle' },
  usecase: { phase: 'idle' },
  sequence: { phase: 'idle' },
  flow: { phase: 'idle' },
})

const emptyDescribe = (): Record<CompareKind, string> => ({
  er: '',
  usecase: '',
  sequence: '',
  flow: '',
})

export default function ComparePanel({
  open,
  current,
  token,
  onClose,
  onKind,
  onLogin,
  onAdopt,
}: {
  open: boolean
  current: DiagramKind | 'flow' | 'papers'
  token?: string
  onClose: () => void
  onKind: (kind: CompareKind) => void
  onLogin: () => void
  onAdopt: (bundle: CompareAdoptBundle, flow?: FlowSpec) => void
}) {
  const { app: t } = useLocale()
  const [describe, setDescribe] = useState(emptyDescribe)
  const [busy, setBusy] = useState(false)
  const [cells, setCells] = useState(emptyCells)
  const abortRef = useRef<AbortController | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    panelRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const labelOf = (kind: CompareKind) =>
    kind === 'usecase' ? t.kindUsecase : kind === 'sequence' ? t.kindSequence : kind === 'flow' ? t.shell.flow : 'E-R'

  const placeholderOf = (kind: CompareKind) =>
    kind === 'usecase'
      ? t.compare.placeholderUsecase
      : kind === 'sequence'
        ? t.compare.placeholderSequence
        : kind === 'flow'
          ? t.compare.placeholderFlow
          : t.compare.placeholderEr

  const filledKinds = KINDS.filter((kind) => describe[kind].trim())

  const setCell = (kind: CompareKind, next: Cell) => {
    setCells((currentCells) => ({ ...currentCells, [kind]: next }))
  }

  const stop = () => {
    abortRef.current?.abort()
  }

  const generate = async () => {
    const jobs = filledKinds
    if (!jobs.length || busy) return
    if (!token) {
      onLogin()
      return
    }
    if (!window.confirm(t.compare.confirmReplace)) return
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setCells((currentCells) => {
      const next = { ...currentCells }
      for (const kind of jobs) next[kind] = { phase: 'generating' }
      return next
    })
    const adopted: CompareAdoptBundle = { describe: {} }
    let adoptedFlow: FlowSpec | undefined
    await Promise.all(
      jobs.map(async (kind) => {
        const text = describe[kind].trim()
        try {
          const outcome: CompareOutcome = await generateCompareKind(kind, text, token, controller.signal, (phase) => {
            if (!controller.signal.aborted) setCell(kind, { phase })
          })
          if (controller.signal.aborted) return
          adopted.describe[kind] = text
          if (outcome.kind === 'flow') {
            adoptedFlow = outcome.spec
            setCell(kind, { phase: 'ready', flow: outcome.spec })
            return
          }
          if (outcome.kind === 'er') adopted.er = { spec: outcome.spec, result: outcome.result }
          if (outcome.kind === 'usecase') adopted.usecase = { spec: outcome.spec, result: outcome.result }
          if (outcome.kind === 'sequence') adopted.sequence = { spec: outcome.spec, result: outcome.result }
          setCell(kind, { phase: 'ready', imageUrl: outcome.result.overview.url })
        } catch (caught) {
          if (controller.signal.aborted) return
          setCell(kind, { phase: 'error', error: caught instanceof Error ? caught.message : t.compare.failed })
        }
      }),
    )
    if (!controller.signal.aborted && (adopted.er || adopted.usecase || adopted.sequence || adoptedFlow)) {
      onAdopt(adopted, adoptedFlow)
    }
    if (abortRef.current === controller) {
      abortRef.current = null
      setBusy(false)
      if (controller.signal.aborted) {
        setCells((currentCells) => {
          const next = { ...currentCells }
          for (const kind of jobs) {
            if (next[kind].phase === 'generating' || next[kind].phase === 'rendering') next[kind] = { phase: 'idle' }
          }
          return next
        })
      }
    }
  }

  if (!open) return null

  return (
    <div className="compare-layer" data-testid="compare-layer">
      <button type="button" className="compare-backdrop" aria-label={t.compare.close} onClick={onClose} />
      <div
        ref={panelRef}
        className="compare-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="compare-title"
        data-testid="compare-panel"
      >
        <div className="compare-head">
          <div>
            <h2 id="compare-title">{t.compare.title}</h2>
            <p>{t.compare.lead}</p>
          </div>
          <button type="button" className="btn" onClick={onClose} data-testid="compare-close">
            {t.compare.close}
          </button>
        </div>
        <div className="compare-describes">
          {KINDS.map((kind) => (
            <label key={kind} className="compare-describe-card">
              <span>{labelOf(kind)}</span>
              <textarea
                data-testid={`compare-describe-${kind}`}
                value={describe[kind]}
                maxLength={DESCRIBE_TEXT_MAX}
                rows={2}
                placeholder={placeholderOf(kind)}
                disabled={busy}
                onChange={(event) => setDescribe((currentDescribe) => ({ ...currentDescribe, [kind]: event.target.value }))}
              />
            </label>
          ))}
        </div>
        <div className="compare-actions">
          {!token ? (
            <button type="button" className="btn btn-primary" onClick={onLogin} data-testid="compare-login">
              {t.compare.goLogin}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void generate()}
              disabled={busy || filledKinds.length === 0}
              data-testid="compare-generate"
            >
              {busy ? t.compare.generating : t.compare.generate}
            </button>
          )}
          {busy ? (
            <button type="button" className="btn" onClick={stop} data-testid="compare-stop">
              {t.compare.stop}
            </button>
          ) : null}
          {!token ? <p className="muted">{t.compare.needLogin}</p> : null}
        </div>
        <div className="compare-grid">
          {KINDS.map((kind) => {
            const cell = cells[kind]
            const active = current === kind
            return (
              <section
                key={kind}
                className={'compare-cell' + (active ? ' is-on' : '')}
                data-testid={`compare-cell-${kind}`}
              >
                <header>
                  <h3>{labelOf(kind)}</h3>
                  {cell.phase === 'ready' ? (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        onKind(kind)
                        onClose()
                      }}
                      data-testid={`compare-open-${kind}`}
                    >
                      {t.compare.openEditor}
                    </button>
                  ) : null}
                </header>
                <div className={'compare-stage' + (cell.phase === 'ready' ? '' : ' is-empty')}>
                  {cell.phase === 'ready' && cell.imageUrl ? (
                    <img src={cell.imageUrl} alt={labelOf(kind)} />
                  ) : null}
                  {cell.phase === 'ready' && cell.flow ? <FlowCompareSvg flow={cell.flow} /> : null}
                  {cell.phase === 'generating' || cell.phase === 'rendering' ? (
                    <p role="status">{cell.phase === 'rendering' ? t.busyLayoutEllipsis : t.busyGenerateEllipsis}</p>
                  ) : null}
                  {cell.phase === 'error' ? <p className="compare-error">{cell.error}</p> : null}
                  {cell.phase === 'idle' ? <p className="muted">{t.compare.empty}</p> : null}
                </div>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
