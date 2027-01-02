import { useState } from 'react'
import CanvasRatioSelect from './CanvasRatioSelect'
import type { RenderFontOption } from '../api'
import type { CanvasRatio, DiagramKind, DiagramLayout, ImageFormat, RenderResult, RenderStyle } from '../types'
import DragOverlay from './DragOverlay'
import { useLocale } from '../LocaleContext'
import { renderFontSizeOptions } from '../renderFontSizes'

interface PreviewPanelProps {
  renderStyle: RenderStyle
  fontOptions: RenderFontOption[]
  stylePending: boolean
  onStyleChange: (style: RenderStyle) => void
  result: RenderResult | null
  loading: boolean
  generating: boolean
  emptyDraft: boolean
  /** 编辑内容与上次出图不一致 */
  stale: boolean
  formatOnly: boolean
  hasSavedLayout: boolean
  renderLabel: string
  blocked: boolean
  tab: string
  format: ImageFormat
  onFormatChange: (format: ImageFormat) => void
  ratio: CanvasRatio
  ratioPending: boolean
  onRatioChange: (ratio: CanvasRatio) => void
  onApplyRatio: () => void
  onTabChange: (tab: string) => void
  onRender: () => void
  onResetLayout: () => void
  onMoveEntity: (entity: string, x: number, y: number) => void
  onMoveRelation: (index: number, x: number, y: number) => void
  onDownloadAll: () => void
  onVectorExport: (format: 'pdf', all: boolean) => void
  onDownloadOne: (url: string, filename: string) => void
  onLoadSample?: () => void
  sampleLabel?: string
  loggedIn?: boolean
  onLogin?: () => void
  diagramKind?: DiagramKind
}

export default function PreviewPanel({
  renderStyle,
  fontOptions,
  stylePending,
  onStyleChange,
  result,
  loading,
  generating,
  emptyDraft,
  stale,
  formatOnly,
  hasSavedLayout,
  renderLabel,
  blocked,
  tab,
  format,
  onFormatChange,
  ratio,
  ratioPending,
  onRatioChange,
  onApplyRatio,
  onTabChange,
  onRender,
  onResetLayout,
  onMoveEntity,
  onMoveRelation,
  onDownloadAll,
  onVectorExport,
  onDownloadOne,
  onLoadSample,
  sampleLabel,
  loggedIn = true,
  onLogin,
  diagramKind = 'er',
}: PreviewPanelProps) {
  const { app } = useLocale()
  const p = app.preview
  const [broken, setBroken] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<string | null>(null)
  const [adjusting, setAdjusting] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const isUseCase = diagramKind === 'usecase'
  const isSequence = diagramKind === 'sequence'
  const overviewLabel = isSequence ? p.overviewSeq : isUseCase ? p.overviewUc : p.overviewEr

  const entityResults = result?.entities ?? []
  const tabs = result
    ? [
        { key: 'overview', label: overviewLabel },
        ...entityResults.map((entry) => ({ key: entry.entity, label: p.attrOf(entry.entity) })),
      ]
    : [{ key: 'overview', label: overviewLabel }]

  const activeKey = tabs.some((entry) => entry.key === tab) ? tab : 'overview'
  const active =
    result && activeKey !== 'overview'
      ? entityResults.find((entry) => entry.entity === activeKey)
      : result?.overview ?? null
  const total = result ? entityResults.length + 1 : 0
  const layout: DiagramLayout | undefined = result?.layout
  const layoutEntities = layout?.entities ?? []
  // 时序与用例总览常偏宽/偏高，默认提供放大；E-R 仅在图面较大时出现
  const canExpand =
    activeKey === 'overview' && !!layout &&
    (isUseCase || isSequence || layoutEntities.length > 15 || layout.width > 12 || layout.height > 9)
  const zoomed = expanded && canExpand
  const zoomWidthPx = layout
    ? layout.width * (isUseCase ? 140 : isSequence ? 110 : 96)
    : undefined
  const quality = layout?.quality
  const useCaseQuality = isUseCase ? layout?.useCaseQuality : undefined
  const unavoidableCrossings = isUseCase ? layout?.unavoidableCrossings ?? 0 : 0
  const useCaseConflicts =
    useCaseQuality && !unavoidableCrossings &&
    useCaseQuality.overlaps + useCaseQuality.boxHits + useCaseQuality.lineConflicts + useCaseQuality.labelConflicts > 0
  const knownClean = (value: typeof useCaseQuality) => !!value &&
    [value.overlaps, value.boxHits, value.lineConflicts, value.labelConflicts].every(n => typeof n === 'number' && Number.isFinite(n) && n === 0)
  const verified =
    quality?.planar && knownClean(quality)
  let qualityLabel = ''
  if (quality) {
    if (!quality.planar) qualityLabel = p.planarFail
    else if (verified)
      qualityLabel = layout?.referenceCount ? p.planarRefs(layout.referenceCount) : p.planarOk
    else if (quality.lineConflicts) qualityLabel = p.planarConflicts(quality.lineConflicts)
    else qualityLabel = p.planarBlocked
  }
  const adjustingOverview = adjusting && activeKey === 'overview'
  const canAdjust = !!layout && layoutEntities.length > 0 && !stale && !loading && !generating
  const showOverlay = adjustingOverview && canAdjust && loaded === result?.overview.url

  const timeText = result
    ? new Date(result.renderedAt).toLocaleTimeString(app.previewPanel.enUs, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : ''

  return (
    <section className="panel preview" id="preview-panel">
      <div className="foot-settings" style={{ padding: '10px 14px' }}>
        <label className="canvas-ratio">{app.previewPanel.font}
          <select value={renderStyle.font} disabled={loading || generating || fontOptions.length === 0}
            onChange={event => onStyleChange({ ...renderStyle, font: event.target.value as RenderStyle['font'] })}>
            {fontOptions.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <label className="canvas-ratio">{app.previewPanel.fontSize}
          <select value={renderStyle.fontSize} disabled={loading || generating}
            onChange={event => onStyleChange({ ...renderStyle, fontSize: Number(event.target.value) })}>
            {renderFontSizeOptions(app.previewPanel)
              .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="canvas-ratio">{app.previewPanel.lineWidth}
          <select value={renderStyle.lineWidth} disabled={loading || generating}
            onChange={event => onStyleChange({ ...renderStyle, lineWidth: Number(event.target.value) })}>
            {[0.25, 0.5, 0.75, 1, 1.5, 2].map(value => <option key={value} value={value}>{value} pt</option>)}
          </select>
        </label>
        {stylePending && <button type="button" className="btn btn-sm" disabled={loading || generating || blocked}
          onClick={onRender}>{app.previewPanel.applyStyle}</button>}
      </div>
      <div className="preview-head">
        <div className="tabs" role="tablist" aria-label={p.tabsAria}>
          {tabs.map((entry) => (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={entry.key === activeKey}
              className={`tab${entry.key === activeKey ? ' is-active' : ''}`}
              onClick={() => onTabChange(entry.key)}
              data-testid={`tab-${entry.key}`}
            >
              {entry.label}
            </button>
          ))}
        </div>

        <div className="preview-actions">
          {useCaseQuality && (
            <span
              className={`badge ${useCaseConflicts || unavoidableCrossings ? 'badge-warn' : 'badge-quiet'}`}
              data-testid="usecase-layout-quality"
              title={unavoidableCrossings
                ? p.crossingsUnavoidableHint
                : `line ${useCaseQuality.lineConflicts} · box ${useCaseQuality.boxHits} · overlap ${useCaseQuality.overlaps} · label ${useCaseQuality.labelConflicts}`}
            >
              {unavoidableCrossings ? p.crossingsUnavoidable(unavoidableCrossings) : useCaseConflicts ? p.conflictDrag : knownClean(useCaseQuality) ? p.routedOk : (app.previewPanel.layoutQualityUnknown)}
            </span>
          )}
          {activeKey === 'overview' && quality && (
            <span
              className={`badge ${verified ? 'badge-quiet' : 'badge-warn'}`}
              title={`line ${quality.lineConflicts} · box ${quality.boxHits} · overlap ${quality.overlaps} · label ${quality.labelConflicts}`}
              data-testid="layout-quality"
            >
              {qualityLabel}
            </span>
          )}
          {stale && (
            <span className="badge badge-warn" data-testid="stale-badge">
              {ratioPending
                ? p.pendingRatio
                : formatOnly
                  ? p.pendingFormat
                  : hasSavedLayout
                    ? p.pendingEditLayout
                    : p.pendingEditRelayout}
            </span>
          )}

          <div className="preview-tools">
            {result && (
              <button
                type="button"
                className="btn btn-sm"
                aria-pressed={adjustingOverview}
                disabled={!canAdjust}
                title={stale || !layout ? p.needRenderFirst : isSequence ? p.dragSeq : isUseCase ? p.dragUc : p.dragEr}
                onClick={() => {
                  onTabChange('overview')
                  setAdjusting(!adjustingOverview)
                }}
              >
                {adjustingOverview ? p.endAdjust : p.startAdjust}
              </button>
            )}
            {canExpand && (
              <button type="button" className="btn btn-sm" aria-pressed={zoomed} onClick={() => setExpanded(!expanded)}>
                {zoomed ? p.fitWindow : p.zoomIn}
              </button>
            )}
            {(result || hasSavedLayout) && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={loading || generating || blocked}
                onClick={onResetLayout}
              >
                {p.resetLayout}
              </button>
            )}
          </div>
        </div>
      </div>

      {showOverlay && (
        <p className="layout-hint">
          {isSequence ? p.dragHintSeq : isUseCase ? p.dragHintUc : p.dragHintEr}
        </p>
      )}
      <div
        className={`stage${zoomed ? ' is-zoomed' : ''}${active ? '' : ' is-empty'}${loading || generating ? ' is-busy' : ''}`}
        aria-busy={loading || generating}
      >
        {active ? (
          broken === active.url ? (
            <div className="empty">
              <p className="empty-title">{p.brokenTitle}</p>
              <p className="hint">{p.brokenHint}</p>
            </div>
          ) : (
            <div className="preview-figure" style={zoomed ? { width: zoomWidthPx } : undefined}>
              <img
                key={active.url}
                src={active.url}
                alt={active.filename}
                className="preview-image"
                data-testid="preview-image"
                draggable={false}
                onError={() => setBroken(active.url)}
                onLoad={() => {
                  setBroken(null)
                  setLoaded(active.url)
                }}
              />
              {showOverlay && layout && (
                <DragOverlay
                  layout={isSequence ? { ...layout, messages: undefined } : layout}
                  onMove={onMoveEntity}
                  onMoveRelation={onMoveRelation}
                  lockAxis={isSequence ? 'x' : undefined}
                  relationLockAxis={isSequence ? 'y' : undefined}
                />
              )}
            </div>
          )
        ) : (
          <div className={`empty${emptyDraft ? ' is-cold' : ''}`} data-testid="preview-empty">
            {/* 线稿仅在冷启动（尚无规格）时出现，避免载入选课等样例后仍衬另一题目的图 */}
            {emptyDraft && !isUseCase && !isSequence && (
              <svg className="empty-sketch" viewBox="0 0 360 132" aria-hidden="true">
                <line className="sketch-line" x1="78" y1="28" x2="78" y2="52" />
                <line className="sketch-line" x1="118" y1="78" x2="156" y2="78" />
                <line className="sketch-line" x1="204" y1="78" x2="242" y2="78" />
                <ellipse cx="78" cy="16" rx="30" ry="15" />
                <text x="78" y="16">
                  姓名
                </text>
                <rect x="36" y="52" width="84" height="36" rx="2" />
                <text x="78" y="70">
                  读者
                </text>
                <polygon points="180,56 204,78 180,100 156,78" />
                <text x="180" y="78">
                  借阅
                </text>
                <rect x="242" y="60" width="84" height="36" rx="2" />
                <text x="284" y="78">
                  图书
                </text>
                <text className="sketch-card" x="136" y="70">
                  n
                </text>
                <text className="sketch-card" x="220" y="70">
                  m
                </text>
              </svg>
            )}
            {emptyDraft && isUseCase && (
              <svg className="empty-sketch" viewBox="0 0 360 132" aria-hidden="true">
                <ellipse cx="56" cy="66" rx="18" ry="12" />
                <line x1="56" y1="78" x2="56" y2="102" />
                <line x1="56" y1="86" x2="40" y2="96" />
                <line x1="56" y1="86" x2="72" y2="96" />
                <line x1="56" y1="102" x2="44" y2="118" />
                <line x1="56" y1="102" x2="68" y2="118" />
                <text x="56" y="128">
                  读者
                </text>
                <line className="sketch-line" x1="78" y1="66" x2="140" y2="66" />
                <rect x="140" y="24" width="160" height="84" rx="4" />
                <text x="220" y="40">
                  图书借阅系统
                </text>
                <ellipse cx="220" cy="70" rx="48" ry="22" />
                <text x="220" y="74">
                  借书
                </text>
              </svg>
            )}
            {emptyDraft && isSequence && (
              <svg className="empty-sketch" viewBox="0 0 360 132" aria-hidden="true">
                <defs>
                  <marker id="seq-empty-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M0 1.2 9 5 0 8.8Z" fill="currentColor" />
                  </marker>
                  <marker id="seq-empty-return" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M1 1.5 9 5 1 8.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                  </marker>
                </defs>
                {/* 参与者头 + 生命线 */}
                <rect x="36" y="10" width="56" height="22" rx="2" />
                <text x="64" y="21">用户</text>
                <line className="sketch-line" x1="64" y1="32" x2="64" y2="124" />
                <rect x="152" y="10" width="56" height="22" rx="2" />
                <text x="180" y="21">前端</text>
                <line className="sketch-line" x1="180" y1="32" x2="180" y2="124" />
                <rect x="268" y="10" width="56" height="22" rx="2" />
                <text x="296" y="21">后端</text>
                <line className="sketch-line" x1="296" y1="32" x2="296" y2="124" />
                {/* 激活条 */}
                <rect className="sketch-bar" x="58" y="46" width="12" height="30" rx="1" />
                <rect className="sketch-bar" x="174" y="46" width="12" height="56" rx="1" />
                <rect className="sketch-bar" x="290" y="62" width="12" height="38" rx="1" />
                {/* 同步 / 返回 / 请求 */}
                <line className="sketch-line" x1="70" y1="54" x2="174" y2="54" markerEnd="url(#seq-empty-arrow)" />
                <text className="sketch-card" x="122" y="48">登录</text>
                <line className="sketch-dash" x1="174" y1="82" x2="70" y2="82" markerEnd="url(#seq-empty-return)" />
                <text className="sketch-card" x="122" y="76">令牌</text>
                <line className="sketch-line" x1="186" y1="70" x2="290" y2="70" markerEnd="url(#seq-empty-arrow)" />
                <text className="sketch-card" x="238" y="64">请求</text>
              </svg>
            )}
            <p className="empty-title">
              {emptyDraft ? p.emptyStart : p.emptyNone}
            </p>
            {emptyDraft ? (
              <>
                <p className="hint">{isSequence ? p.emptyHintSeq : isUseCase ? p.emptyHintUc : p.emptyHintEr}</p>
                {onLoadSample && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={onLoadSample}
                    disabled={loading || generating}
                    data-testid="preview-load-sample"
                  >
                    {sampleLabel || (isSequence ? app.loadSampleSeq : isUseCase ? app.loadSampleUc : app.loadSampleEr)}
                  </button>
                )}
              </>
            ) : !loggedIn && onLogin ? (
              <>
                <p className="hint">{p.readyLogin}</p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onLogin}
                  disabled={loading || generating}
                  data-testid="preview-login"
                >
                  {app.goLogin}
                </button>
              </>
            ) : (
              <>
                <p className="hint">{p.readyRender}</p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onRender}
                  disabled={loading || generating || blocked}
                >
                  {renderLabel}
                </button>
              </>
            )}
          </div>
        )}

        {(loading || generating) && (
          <div className="stage-loading" data-testid="preview-loading" role="status">
            <div className="stage-loading-card">
              <span className="spinner" aria-hidden="true" />
              <div className="stage-loading-copy">
                <strong>{loading ? p.busyLayout : p.busyGen}</strong>
                <span>
                  {loading
                    ? (isSequence ? p.soonSeq : isUseCase ? p.soonUc : p.soonEr)
                    : isSequence
                      ? p.modelSeq
                      : isUseCase
                        ? p.modelUc
                        : p.modelEr}
                </span>
              </div>
              <div className="stage-loading-bar" aria-hidden="true">
                <i />
              </div>
            </div>
          </div>
        )}
      </div>

      {!emptyDraft || result ? (
        <div className={`preview-foot${result ? ' has-result' : ' is-pending'}`}>
          <div className="foot-meta">
            {result ? (
              <>
                <code className="file-name">{active ? active.filename : '—'}</code>
                <span className="muted">{p.figuresCount(total, timeText)}</span>
              </>
            ) : (
              <span className="muted">{p.footHint(renderLabel)}</span>
            )}
          </div>

          {result ? (
            <div className="foot-actions">
              <div className="foot-settings" role="group" aria-label={p.exportSettings}>
                <span className="foot-label">{p.format}</span>
                <div className="segmented" role="group" aria-label={p.imageFormat}>
                  {(['png', 'svg'] as ImageFormat[]).map((option) => (
                    <button
                      key={option}
                      type="button"
                      className={`seg${format === option ? ' is-active' : ''}`}
                      aria-pressed={format === option}
                      onClick={() => onFormatChange(option)}
                      disabled={loading || generating}
                      title={
                        format === option
                          ? p.currentFormat(option.toUpperCase())
                          : p.changeFormat(option.toUpperCase())
                      }
                      data-testid={`format-${option}`}
                    >
                      {option.toUpperCase()}
                    </button>
                  ))}
                </div>
                <CanvasRatioSelect ratio={ratio} onChange={onRatioChange} disabled={loading || generating} />
                {ratioPending && (
                  <button type="button" className="btn btn-sm" onClick={stylePending ? onRender : onApplyRatio} disabled={loading || generating}>
                    {p.applyRatio}
                  </button>
                )}
              </div>
              <div className="foot-download">
                <button type="button" className="btn btn-sm"
                  disabled={!active || loading || generating || stale || !loggedIn}
                  title={stale ? (app.previewPanel.applyEditsByLayingOutFirst) : undefined}
                  onClick={() => onVectorExport('pdf', false)}>
                  {app.previewPanel.exportCurrentPdf}
                </button>
                {total > 1 && <button type="button" className="link-btn"
                  disabled={loading || generating || stale || !loggedIn} onClick={() => onVectorExport('pdf', true)}>
                  {app.previewPanel.allPdf}
                </button>}
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => active && onDownloadOne(active.url, active.filename)}
                  disabled={!active || loading || ratioPending || stylePending}
                  data-testid="download-current"
                >
                  {p.downloadCurrent}
                </button>
                <button
                  type="button"
                  className="link-btn"
                  onClick={onDownloadAll}
                  disabled={!total || loading || ratioPending || stylePending}
                  data-testid="download-all"
                >
                  {p.downloadAllCount(total)}
                </button>
              </div>
            </div>
          ) : (
            <div className="foot-actions foot-actions-pending">
              <span className="foot-label">{p.nextFormat}</span>
              <div className="segmented" role="group" aria-label={p.imageFormat}>
                {(['png', 'svg'] as ImageFormat[]).map((option) => (
                  <button
                    key={option}
                    type="button"
                    className={`seg${format === option ? ' is-active' : ''}`}
                    aria-pressed={format === option}
                    onClick={() => onFormatChange(option)}
                    disabled={loading || generating}
                    title={
                      format === option
                        ? p.currentFormat(option.toUpperCase())
                        : p.changeFormat(option.toUpperCase())
                    }
                    data-testid={`format-${option}`}
                  >
                    {option.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </section>
  )
}
