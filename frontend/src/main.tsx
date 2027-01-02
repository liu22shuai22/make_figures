import { StrictMode, Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import Welcome from './Welcome'
import AiAssistant from './components/AiAssistant'
import type { AssistantDraft } from './components/ModelAssistant'
import './styles.css'
import { applyTheme, readTheme } from './theme'
import type { Theme } from './theme'
import { LocaleProvider, useLocale } from './LocaleContext'
import { readLocale } from './locale'
import { resolveApp } from './localeBundles'
import { clearSession, loadSession, logoutSession, verifySession } from './auth'
import type { AuthSession } from './auth'
import { AUTH_CHANGE_EVENT, AUTH_STORAGE_KEY } from './brandStorage'
import ComparePanel from './components/ComparePanel'
import type { CompareKind } from './compareGenerate'
import { singleAdoption, type CompareReader, type CompareDrafts } from './compareDrafts'
import type { DiagramKind, FlowWorkbenchCommand, WorkbenchCommand } from './types'
import { isEmptyWorkbenchSnapshot, loadWorkbenchDraft } from './workbenchDraft'

const TokenUsage = lazy(() => import('./TokenUsage'))
const ApiPlatform = lazy(() => import('./ApiPlatform'))
const AuthPage = lazy(() => import('./AuthPage'))

function RouteFallback() {
  const { app } = useLocale()
  return (
    <div className="app" role="status" aria-busy="true" data-testid="route-fallback">
      <div className="messages" style={{ padding: '48px 24px', textAlign: 'center' }}>
        <span className="spinner spinner-accent" aria-hidden="true" />
        <p className="muted" style={{ marginTop: 12 }}>{app.busyLayoutEllipsis}</p>
      </div>
    </div>
  )
}

function readyApiBase(): string {
  const raw = window.__SEMANTIC_SAND_API__
  return typeof raw === 'string' ? raw.trim().replace(/\/$/, '') : ''
}

async function hydrateDesktopApiBase() {
  const { isTauri } = await import('./desktopEnv')
  if (!isTauri()) return
  const openExternal = window.open.bind(window)
  window.open = ((url?: string | URL, target?: string, features?: string) => {
    const href = typeof url === 'string' ? url : url?.href
    if (href && /^https?:/i.test(href)) {
      void import('@tauri-apps/api/core').then(({ invoke }) =>
        invoke('plugin:opener|open_url', { url: href }),
      )
      return null
    }
    return openExternal(url, target, features)
  }) as typeof window.open
  if (readyApiBase()) return
  const { invoke } = await import('@tauri-apps/api/core')
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    const existing = readyApiBase()
    if (existing) return
    try {
      const base = await invoke<string>('get_api_base')
      if (typeof base === 'string' && base.trim()) {
        window.__SEMANTIC_SAND_API__ = base.replace(/\/$/, '')
        return
      }
    } catch {
      /* The desktop shell has not published the API address yet. */
    }
    await new Promise((resolve) => window.setTimeout(resolve, 200))
  }
  throw new Error('desktop api base unavailable')
}

const container = document.getElementById('root')
if (!container) throw new Error(resolveApp(readLocale()).shell.rootMountMissing)

const WORKBENCH = '/workbench'
const FLOW = '/workbench/flow'
const PAPERS = '/workbench/papers'
const FlowWorkbench = lazy(() => import('./FlowWorkbench'))
const PapersWorkbench = lazy(() => import('./PapersWorkbench'))
const USAGE = '/usage'
const API_PLATFORM = '/api-platform'
const LOGIN = '/login'
const REGISTER = '/register'
const HOME = '/'

const normalize = (pathname: string) => {
  const path = pathname.replace(/\/+$/, '')
  if (
    path === FLOW
    || path === PAPERS
    || path === WORKBENCH
    || path === USAGE
    || path === API_PLATFORM
    || path === LOGIN
    || path === REGISTER
  ) {
    return path
  }
  return HOME
}

type Route =
  | typeof FLOW
  | typeof PAPERS
  | typeof HOME
  | typeof WORKBENCH
  | typeof USAGE
  | typeof API_PLATFORM
  | typeof LOGIN
  | typeof REGISTER
function Root() {
  const { locale, welcome, app } = useLocale()
  const [route, setRoute] = useState<Route>(() => normalize(window.location.pathname))
  const [command, setCommand] = useState<WorkbenchCommand | null>(null)
  const [flowCommand, setFlowCommand] = useState<FlowWorkbenchCommand | null>(null)
  const [theme, setTheme] = useState<Theme>(readTheme)
  const [auth, setAuth] = useState<AuthSession | null>(() => loadSession())
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [paperFocusId, setPaperFocusId] = useState<string>()
  const [paperFocusNonce, setPaperFocusNonce] = useState(0)
  const [reviewRequest, setReviewRequest] = useState<{ nonce: number; token?: string }>()
  const [assistantDraft, setAssistantDraft] = useState<AssistantDraft>()
  const [flowAssistantDraft, setFlowAssistantDraft] = useState<AssistantDraft>()
  const [assistantTarget, setAssistantTarget] = useState<string>()
  const [selectedKind, setSelectedKind] = useState<{ kind: DiagramKind; nonce: number }>()
  const [workbenchKind, setWorkbenchKind] = useState<DiagramKind>('er')
  const [compareOpen, setCompareOpen] = useState(false)
  const diagrams = useRef<CompareReader>(null)
  const flowReader = useRef<CompareReader>(null)
  const [drafts, setDrafts] = useState<CompareDrafts>({})
  const openCompare = () => {
    setDrafts({ ...diagrams.current?.(), ...flowReader.current?.() })
    setCompareOpen(true)
  }
  const nonce = useRef(0)
  const activeKind: DiagramKind | 'flow' | 'papers' =
    route === FLOW ? 'flow' : route === PAPERS ? 'papers' : workbenchKind

  // 首帧对齐 index.html 里预设的 data-theme，避免闪一下浅色
  useEffect(() => {
    applyTheme(theme, false)
  }, [theme])

  const toggleTheme = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    setTheme(next)
  }

  useEffect(() => {
    const onPopState = () => setRoute(normalize(window.location.pathname))
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    if (route === HOME) {
      document.title = welcome.pageTitle
      return
    }
    document.title =
      route === FLOW
        ? (app.shell.flowchartWorkbench)
        : route === PAPERS
          ? app.pageTitlePapers
          : route === USAGE
            ? app.usage.pageTitle
            : route === API_PLATFORM
              ? app.api.pageTitle
              : route === WORKBENCH
                ? app.pageTitleWorkbench
                : route === LOGIN
                  ? app.pageTitleLogin
                  : route === REGISTER
                    ? app.pageTitleRegister
                    : welcome.pageTitle
  }, [route, locale, welcome.pageTitle, app])

  useEffect(() => {
    if (!auth) return
    let cancelled = false
    let checking = false
    const check = async () => {
      if (checking || cancelled) return
      checking = true
      const valid = await verifySession(auth)
      checking = false
      if (!cancelled && valid === false) {
        clearSession(auth)
        setAuth((current) => (current?.token === auth.token ? null : current))
      }
    }
    void check()
    window.addEventListener('focus', check)
    window.addEventListener('online', check)
    return () => {
      cancelled = true
      window.removeEventListener('focus', check)
      window.removeEventListener('online', check)
    }
  }, [auth])

  useEffect(() => {
    const sync = () => setAuth(loadSession())
    const onStorage = (event: StorageEvent) => {
      if (event.key === AUTH_STORAGE_KEY || event.key === null) sync()
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener(AUTH_CHANGE_EVENT, sync)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener(AUTH_CHANGE_EVENT, sync)
    }
  }, [])

  // 必须在 render 阶段处理换号：若放到 useEffect，子组件 effect 会先跑并重放旧 command。
  const authUser = auth?.username ?? null
  const seenUser = useRef(authUser)
  if (seenUser.current !== authUser) {
    const prev = seenUser.current
    seenUser.current = authUser
    const leavingAccount = prev != null
    const guestLoggingIn = prev == null && authUser != null
    const incomingHasDraft = (() => {
      if (!authUser) return false
      const snapshot = loadWorkbenchDraft(authUser)
      return Boolean(snapshot && !isEmptyWorkbenchSnapshot(snapshot))
    })()

    setCompareOpen(false)
    setDrafts({})
    setPaperFocusId(undefined)
    setReviewRequest(undefined)
    setAssistantTarget(undefined)

    // 离开账号必清；游客登录但目标账号已有草稿也清，避免样例盖掉 hydrate
    if (leavingAccount || (guestLoggingIn && incomingHasDraft)) {
      setCommand(null)
      setFlowCommand(null)
      setSelectedKind(undefined)
      setAssistantDraft(undefined)
      setFlowAssistantDraft(undefined)
    }
  }

  const handleLogout = () => {
    if (auth) void logoutSession(auth)
    setAuth(null)
  }

  // 保留工作台的挂载状态，切换页面时可以继续编辑原草稿。
  const go = (next: Route, action?: WorkbenchCommand['type'] | Omit<WorkbenchCommand, 'nonce'>) => {
    if (window.location.pathname !== next) window.history.pushState(null, '', next)
    setRoute(next)
    if (action) {
      nonce.current += 1
      setCommand(
        typeof action === 'string'
          ? { type: action, nonce: nonce.current }
          : { ...action, nonce: nonce.current },
      )
    }
  }

  const openPapers = (paperId?: string) => {
    if (paperId) {
      setPaperFocusId(paperId)
      setPaperFocusNonce((n) => n + 1)
    }
    go(PAPERS)
  }

  useLayoutEffect(() => {
    if (route !== WORKBENCH || !assistantTarget || !assistantDraft) return
    assistantDraft.onLocate(assistantTarget)
    setAssistantTarget(undefined)
  }, [route, assistantTarget, assistantDraft])

  return (
    <>
      <div hidden={route !== HOME}>
        <Welcome
          onStart={() => go(WORKBENCH, 'focus')}
          onSample={() => go(WORKBENCH, 'sample')}
          onUseCaseSample={() => go(WORKBENCH, 'usecase-sample')}
          onSequenceSample={() => go(WORKBENCH, 'sequence-sample')}
          onFlowSample={() => {
            nonce.current += 1
            setFlowCommand({ type: 'sample', nonce: nonce.current })
            go(FLOW)
          }}
          onDescribe={(text, diagramKind) => {
            if (diagramKind === 'flow') {
              nonce.current += 1
              setFlowCommand({ type: 'describe', text, nonce: nonce.current })
              go(FLOW)
              return
            }
            go(WORKBENCH, { type: 'describe', text, diagramKind })
          }}
          onOpen={() => go(WORKBENCH)}
          onOpenApiPlatform={() => go(API_PLATFORM)}
          onLogin={() => go(LOGIN)}
          onLogout={handleLogout}
          username={auth?.username ?? null}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      </div>
      <div hidden={route !== WORKBENCH}>
        <App
          key={auth?.username ?? 'guest'}
          compareReader={diagrams}
          command={command}
          selectedKind={selectedKind}
          onOpenCompare={openCompare}
          onDiagramKindChange={setWorkbenchKind}
          onFlow={() => go(FLOW)}
          onHome={() => go(HOME)}
          onUsage={() => go(USAGE)}
          onLogin={() => go(LOGIN)}
          username={auth?.username ?? null}
          token={auth?.token}
          active={route === WORKBENCH}
          onOpenApiPlatform={() => go(API_PLATFORM)}
          onAssistantDraft={setAssistantDraft}
          onReview={() => { setReviewRequest({ nonce: Date.now(), token: auth?.token }); setAssistantOpen(true) }}
          onPapers={() => openPapers()}
        />
      </div>
      <div hidden={route !== HOME && route !== WORKBENCH && route !== FLOW && route !== PAPERS}>
        <AiAssistant
          reviewRequest={reviewRequest}
          key={auth?.token ?? 'guest'}
          onUsage={() => { setAssistantOpen(false); go(USAGE) }}
          open={assistantOpen}
          onOpenChange={setAssistantOpen}
          // 每页只绑定自己的草稿：文稿页不传，避免静默改背后的图
          workbench={route === WORKBENCH ? assistantDraft : route === FLOW ? flowAssistantDraft : undefined}
          token={auth?.token}
          variant={route === WORKBENCH || route === FLOW ? 'workbench' : 'welcome'}
          onPaperUpdated={(paperId) => openPapers(paperId)}
          onStart={() => {
            setAssistantOpen(false)
            if (route !== FLOW) go(WORKBENCH, 'focus')
          }}
          onSample={() => {
            if (route !== FLOW) {
              go(WORKBENCH, 'sample')
              return
            }
            nonce.current += 1
            setFlowCommand({ type: 'sample', nonce: nonce.current })
          }}
          onOpen={() => go(route === WORKBENCH || route === FLOW || route === PAPERS ? HOME : WORKBENCH)}
          onLocate={(id) => {
            setAssistantOpen(false)
            setAssistantTarget(id)
            go(WORKBENCH)
          }}
        />
      </div>
      <Suspense fallback={<RouteFallback />}>
        <div hidden={route !== FLOW}>
          <FlowWorkbench
            key={auth?.username}
            token={auth?.token}
            username={auth?.username ?? null}
            compareReader={flowReader}
            command={flowCommand}
            onOpenCompare={openCompare}
            onKind={(kind) => {
              setSelectedKind({ kind, nonce: ++nonce.current })
              go(WORKBENCH)
            }}
            onFlow={() => go(FLOW)}
            onHome={() => go(HOME)}
            onLogin={() => go(LOGIN)}
            onChannel={() => go(API_PLATFORM)}
            onUsage={() => go(USAGE)}
            onPapers={() => openPapers()}
            onAssistantDraft={setFlowAssistantDraft}
          />
        </div>
        <div hidden={route !== PAPERS}>
          <PapersWorkbench
            key={auth?.username}
            token={auth?.token}
            username={auth?.username ?? null}
            focusPaperId={paperFocusId}
            focusNonce={paperFocusNonce}
            onHome={() => go(HOME)}
            onOpenCompare={openCompare}
            onKind={(kind) => {
              setSelectedKind({ kind, nonce: ++nonce.current })
              go(WORKBENCH)
            }}
            onFlow={() => go(FLOW)}
            onLogin={() => go(LOGIN)}
            onUsage={() => go(USAGE)}
            onChannel={() => go(API_PLATFORM)}
            onBack={() => go(WORKBENCH)}
          />
        </div>
        {route === USAGE && (
          <TokenUsage key={auth?.username ?? 'guest'} onBack={() => go(WORKBENCH)} />
        )}
        {route === API_PLATFORM && (
          <ApiPlatform
            key={auth?.username ?? 'guest'}
            onBack={() => go(WORKBENCH)}
            onLogin={() => go(LOGIN)}
            token={auth?.token ?? null}
          />
        )}
        {(route === LOGIN || route === REGISTER) && (
          <AuthPage
            mode={route === REGISTER ? 'register' : 'login'}
            onModeChange={(mode) => go(mode === 'register' ? REGISTER : LOGIN)}
            onSuccess={(session) => {
              setAuth(session)
              go(WORKBENCH)
            }}
            onBack={() => go(HOME)}
          />
        )}
      </Suspense>
      {(route === WORKBENCH || route === FLOW || route === PAPERS) && (
        <ComparePanel
          key={authUser ?? "guest"}
          drafts={drafts}
          open={compareOpen}
          current={activeKind}
          username={authUser}
          token={auth?.token}
          onClose={() => setCompareOpen(false)}
          onKind={(kind: CompareKind) => {
            if (kind === 'flow') {
              go(FLOW)
              return
            }
            setSelectedKind({ kind, nonce: ++nonce.current })
            go(WORKBENCH)
          }}
          onLogin={() => {
            setCompareOpen(false)
            go(LOGIN)
          }}
          onAdopt={(outcome, text) => {
            const { bundle } = singleAdoption(outcome, text)
            const draft = outcome.kind === 'flow'
              ? { title: outcome.spec.title, flow: outcome.spec, positions: outcome.positions, style: outcome.style ?? drafts.flow?.style }
              : { title: outcome.spec.title, imageUrl: outcome.result.overview.url }
            setDrafts(prev => ({ ...prev, [outcome.kind]: draft }))
            if (outcome.kind === 'flow') setFlowCommand({ type: 'adopt', nonce: ++nonce.current, text, spec: outcome.spec, positions: outcome.positions, style: outcome.style })
            else setCommand({ type: 'adopt-compare', nonce: ++nonce.current, adopt: bundle })
          }}
        />
      )}
    </>
  )
}

void hydrateDesktopApiBase().then(
  () => {
    createRoot(container).render(
      <StrictMode>
        <LocaleProvider>
          <Root />
        </LocaleProvider>
      </StrictMode>,
    )
  },
  () => {
    container.textContent = resolveApp(readLocale()).shell.startupConnectFail
  },
)
