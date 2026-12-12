import type { RefObject } from 'react'
import type { ChangeEvent } from 'react'
import BrandMark from './BrandMark'
import DiagramKindSwitch from './DiagramKindSwitch'
import ProviderIcon from './ProviderIcon'
import { useLocale } from '../LocaleContext'
import type { ProviderPublic } from '../providersApi'
import type { DiagramKind } from '../types'

interface WorkbenchTopbarProps {
  diagramKind: DiagramKind | 'flow'
  generating: boolean
  loading: boolean
  emptyDraft: boolean
  blocked: boolean
  /** showRender 为 false 时可省略 */
  renderLabel?: string
  activeChannel: ProviderPublic | null
  username: string | null
  fileInput: RefObject<HTMLInputElement>
  /** 流程图等本地即时预览可不显示「重新排版」 */
  showRender?: boolean
  onFlow?: () => void
  onHome: () => void
  onDiagramKindChange: (kind: DiagramKind) => void
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => void
  onRender?: () => void
  onStopGeneration: () => void
  onOpenApiPlatform: () => void
  onUsage: () => void
  onLogin: () => void
  onPapers?: () => void
}

export default function WorkbenchTopbar({
  diagramKind,
  generating,
  loading,
  emptyDraft,
  blocked,
  renderLabel,
  activeChannel,
  username,
  fileInput,
  showRender = true,
  onFlow,
  onHome,
  onDiagramKindChange,
  onFileChange,
  onRender,
  onStopGeneration,
  onOpenApiPlatform,
  onUsage,
  onLogin,
  onPapers,
}: WorkbenchTopbarProps) {
  const { locale, app: t } = useLocale()
  const a = t.assistant
  const subtitle =
    diagramKind === 'flow'
      ? locale === 'zh'
        ? '描述业务，生成可编辑的流程图'
        : 'Describe a process, edit an exportable flowchart'
      : diagramKind === 'usecase'
        ? t.workbenchSubUc
        : diagramKind === 'sequence'
          ? t.workbenchSubSeq
          : t.workbenchSubEr

  return (
    <header className="topbar">
      <a
        className="brand"
        href="/"
        onClick={(event) => {
          event.preventDefault()
          onHome()
        }}
        title={t.homeTitle}
        data-testid="go-home"
      >
        <BrandMark />
        <div className="brand-text">
          <h1>{t.workbenchTitle}</h1>
          <p>{subtitle}</p>
        </div>
      </a>

      <DiagramKindSwitch
        onFlow={onFlow}
        value={diagramKind}
        onChange={onDiagramKindChange}
        disabled={generating || loading}
      />

      <div className="toolbar">
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={onFileChange}
          data-testid="file-input"
        />

        {(generating || loading) && (
          <span className="wb-busy" data-testid="wb-busy" role="status">
            <span className="spinner spinner-sm spinner-accent" aria-hidden="true" />
            {loading ? t.busyLayout : t.busyGenerate}
          </span>
        )}

        {generating && <button type="button" className="btn" onClick={onStopGeneration} data-testid="stop-generation">{t.stopGeneration}</button>}
        {showRender && !emptyDraft && (
          <button
            type="button"
            className={loading || generating ? 'btn btn-primary is-busy' : blocked ? 'btn' : 'btn btn-primary'}
            onClick={onRender}
            disabled={loading || generating || blocked}
            title={blocked ? t.fixLeftFirst : t.submitLayout}
            data-testid="render"
            aria-busy={loading || generating}
          >
            {loading ? (
              <>
                <span className="spinner spinner-sm" aria-hidden="true" />
                {t.busyLayoutEllipsis}
              </>
            ) : generating ? (
              <>
                <span className="spinner spinner-sm" aria-hidden="true" />
                {t.busyGenerateEllipsis}
              </>
            ) : (
              renderLabel
            )}
          </button>
        )}

        <button
          type="button"
          className={
            'wb-channel' +
            (activeChannel?.ready ? ' is-ready' : activeChannel ? ' is-warn' : ' is-idle')
          }
          onClick={onOpenApiPlatform}
          title={
            activeChannel
              ? t.channelOpenNamed(activeChannel.name, activeChannel.model || t.channelNoModel)
              : t.channelOpenTitle
          }
          data-testid="open-api-platform"
          data-provider={activeChannel?.preset || undefined}
        >
          {activeChannel ? (
            <ProviderIcon id={activeChannel.preset} size={15} className="wb-channel-logo" />
          ) : null}
          <span className="wb-channel-copy">
            <em>
              {activeChannel?.ready
                ? t.channelReady
                : activeChannel
                  ? t.channelWarn
                  : username
                    ? t.channelIdle
                    : t.apiPlatform}
            </em>
            <strong>
              {activeChannel ? activeChannel.name : username ? t.channelConnect : t.channelModels}
            </strong>
          </span>
        </button>
        <button type="button" className="btn btn-ghost" onClick={onUsage}>
          {t.tokenUsage}
        </button>
        {onPapers ? (
          <button
            type="button"
            className="btn"
            onClick={onPapers}
            disabled={generating || loading}
            data-testid="open-papers"
            title={a.papersHint}
          >
            {a.tabPapers}
          </button>
        ) : null}
        {!username && (
          <button type="button" className="btn btn-primary" onClick={onLogin} data-testid="login-entry">
            {t.login}
          </button>
        )}
      </div>
    </header>
  )
}
