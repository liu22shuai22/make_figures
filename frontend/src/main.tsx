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
import { clearSession, loadSession, logoutSession, verifySession } from './auth'
import type { AuthSession } from './auth'
import type { DiagramKind, WorkbenchCommand } from './types'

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

const container = document.getElementById('root')
if (!container) throw new Error('找不到 #root 挂载点')

const WORKBENCH = '/workbench'
const FLOW = '/workbench/flow'
const FlowWorkbench = lazy(() => import('./FlowWorkbench'))
const USAGE = '/usage'
const API_PLATFORM = '/api-platform'
const LOGIN = '/login'
const REGISTER = '/register'
const HOME = '/'

const normalize = (pathname: string) => {
  const path = pathname.replace(/\/+$/, '')
  if (path === FLOW || path === WORKBENCH || path === USAGE || path === API_PLATFORM || path === LOGIN || path === REGISTER) {
    return path
  }
  return HOME
}

type Route = typeof FLOW | typeof HOME | typeof WORKBENCH | typeof USAGE | typeof API_PLATFORM | typeof LOGIN | typeof REGISTER
function Root() {
  const { locale, welcome, app } = useLocale()
  const [route, setRoute] = useState<Route>(() => normalize(window.location.pathname))
  const [command, setCommand] = useState<WorkbenchCommand | null>(null)
  const [theme, setTheme] = useState<Theme>(readTheme)
  const [auth, setAuth] = useState<AuthSession | null>(() => loadSession())
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [reviewRequest, setReviewRequest] = useState<{ nonce: number; token?: string }>()
  const [assistantDraft, setAssistantDraft] = useState<AssistantDraft>()
  const [assistantTarget, setAssistantTarget] = useState<string>()
  const [selectedKind, setSelectedKind] = useState<{ kind: DiagramKind; nonce: number }>()
  const nonce = useRef(0)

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
      route === FLOW ? (locale === 'zh' ? '流程图工作台' : 'Flowchart workbench') : route === USAGE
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
      if (event.key === 'erflow-auth' || event.key === null) sync()
    }
    window.addEventListener('storage', onStorage)
    window.addEventListener('erflow-auth-change', sync)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('erflow-auth-change', sync)
    }
  }, [])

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
          onDescribe={(text, diagramKind) =>
            go(WORKBENCH, { type: 'describe', text, diagramKind })
          }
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
          command={command}
          selectedKind={selectedKind}
          onFlow={() => go(FLOW)}
          onHome={() => go(HOME)}
          onUsage={() => go(USAGE)}
          onLogin={() => go(LOGIN)}
          username={auth?.username ?? null}
          token={auth?.token}
          onOpenApiPlatform={() => go(API_PLATFORM)}
          onAssistantDraft={setAssistantDraft}
          onReview={() => { setReviewRequest({ nonce: Date.now(), token: auth?.token }); setAssistantOpen(true) }}
        />
      </div>
      <div hidden={route !== HOME && route !== WORKBENCH && route !== FLOW}>
        <AiAssistant
          reviewRequest={reviewRequest}
          key={auth?.token ?? 'guest'}
          onUsage={() => { setAssistantOpen(false); go(USAGE) }}
          open={assistantOpen}
          onOpenChange={setAssistantOpen}
          workbench={assistantDraft}
          token={auth?.token}
          variant={route === WORKBENCH || route === FLOW ? 'workbench' : 'welcome'}
          onStart={() => {
            setAssistantOpen(false)
            go(WORKBENCH, 'focus')
          }}
          onSample={() => go(WORKBENCH, 'sample')}
          onOpen={() => go(route === WORKBENCH || route === FLOW ? HOME : WORKBENCH)}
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
            onKind={(kind) => {
              setSelectedKind({ kind, nonce: ++nonce.current })
              go(WORKBENCH)
            }}
            onHome={() => go(HOME)}
            onLogin={() => go(LOGIN)}
            onChannel={() => go(API_PLATFORM)}
            onUsage={() => go(USAGE)}
          />
        </div>
        {route === USAGE && <TokenUsage onBack={() => go(WORKBENCH)} />}
        {route === API_PLATFORM && (
          <ApiPlatform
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
    </>
  )
}

createRoot(container).render(
  <StrictMode>
    <LocaleProvider>
      <Root />
    </LocaleProvider>
  </StrictMode>,
)
