import { useEffect, useRef, useState } from 'react'
import BrandMark from './components/BrandMark'
import { loginAccount, registerAccount, requestEmailCode } from './auth'
import type { AuthSession } from './auth'
import { useLocale } from './LocaleContext'

interface AuthPageProps {
  mode: 'login' | 'register'
  onModeChange: (mode: 'login' | 'register') => void
  /** 登录/注册成功：带着会话回工作台 */
  onSuccess: (session: AuthSession) => void
  /** 回到欢迎页 */
  onBack: () => void
}

function EyeIcon({ off }: { off?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 12c1.8-4.5 5.5-7.5 9.5-7.5s7.7 3 9.5 7.5c-1.8 4.5-5.5 7.5-9.5 7.5S4.3 16.5 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  )
}

export default function AuthPage({ mode, onModeChange, onSuccess, onBack }: AuthPageProps) {
  const { app } = useLocale()
  const a = app.auth

  function judgePassword(pw: string): { level: 0 | 1 | 2 | 3; label: string } {
    if (!pw) return { level: 0, label: '' }
    let score = 0
    if (pw.length >= 6) score += 1
    if (pw.length >= 10 || /[^A-Za-z0-9]/.test(pw)) score += 1
    if (/[A-Za-z]/.test(pw) && /\d/.test(pw)) score += 1
    const level = Math.min(3, Math.max(1, score)) as 1 | 2 | 3
    return { level, label: level === 1 ? a.weak : level === 2 ? a.medium : a.strong }
  }

  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [sendingCode, setSendingCode] = useState(false)
  const [cooldown, setCooldown] = useState(0)
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const firstFieldRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setError('')
    setEmail('')
    setCode('')
    setConfirm('')
    setShowPassword(false)
    firstFieldRef.current?.focus()
  }, [mode])

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(() => setCooldown((value) => value - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && email.trim().length <= 254
  const codeOk = /^\d{6}$/.test(code.trim())
  const confirmBad = mode === 'register' && confirm.length > 0 && confirm !== password
  const strength = judgePassword(password)

  const switchMode = (next: 'login' | 'register') => {
    if (!busy && next !== mode) onModeChange(next)
  }

  const sendCode = async () => {
    if (!emailOk || sendingCode || cooldown > 0) return
    setError('')
    setSendingCode(true)
    try {
      await requestEmailCode(email.trim())
      setCooldown(60)
    } catch (requestError) {
      setError((requestError as Error).message || a.errSendCode)
    } finally {
      setSendingCode(false)
    }
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError('')

    const name = username.trim()
    if (name.length < 2 || name.length > 24) {
      setError(a.errName(a.nameHint))
      return
    }
    if (mode === 'register' && !emailOk) {
      setError(a.errEmail)
      return
    }
    if (mode === 'register' && !codeOk) {
      setError(a.errCode)
      return
    }
    if (password.length < 6 || password.length > 64) {
      setError(a.errPassword(a.pwHint))
      return
    }
    if (mode === 'register' && password !== confirm) {
      setError(a.errConfirm)
      return
    }

    setBusy(true)
    try {
      const session = mode === 'register'
        ? await registerAccount(name, password, email.trim(), code.trim())
        : await loginAccount(name, password)
      onSuccess(session)
    } catch (requestError) {
      setError((requestError as Error).message || a.errRequest)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="app auth-app">
      <main className="auth-main">
        <section className={'auth-panel' + (mode === 'login' ? ' is-login' : '')}>
          <a
            className="auth-brand"
            href="/"
            onClick={(event) => {
              event.preventDefault()
              onBack()
            }}
            title={app.homeTitle}
            data-testid="auth-back-home"
          >
            <BrandMark size={28} />
            <span className="auth-brand-name">{app.brandName}</span>
          </a>

          <form className="auth-form" onSubmit={submit} noValidate>
            <div className="auth-form-head">
              <h1>{mode === 'login' ? a.loginTitle : a.registerTitle}</h1>
              {mode === 'register' && <p className="auth-sub">{a.registerSub}</p>}
            </div>

            <label className="auth-field">
              <span className="auth-label">{a.username}</span>
              <span className="auth-input">
                <input
                  ref={firstFieldRef}
                  type="text"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  autoComplete="username"
                  placeholder={a.usernamePh}
                  data-testid="auth-username"
                  maxLength={24}
                  autoFocus
                />
              </span>
            </label>

            {mode === 'register' && (
              <label className="auth-field">
                <span className="auth-label">{a.email}</span>
                <span className="auth-input">
                  <input
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoComplete="email"
                    placeholder={a.emailPh}
                    data-testid="auth-email"
                    maxLength={254}
                  />
                </span>
              </label>
            )}

            {mode === 'register' && (
              <label className="auth-field">
                <span className="auth-label">{a.code}</span>
                <span className="auth-code-line">
                  <span className="auth-input">
                    <input
                      type="text"
                      inputMode="numeric"
                      value={code}
                      onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                      autoComplete="one-time-code"
                      placeholder={a.codePh}
                      data-testid="auth-code"
                      maxLength={6}
                    />
                  </span>
                  <button
                    type="button"
                    className="btn auth-code-send"
                    onClick={sendCode}
                    disabled={!emailOk || sendingCode || cooldown > 0}
                    data-testid="auth-send-code"
                  >
                    {sendingCode ? a.sending : cooldown > 0 ? a.cooldown(cooldown) : a.sendCode}
                  </button>
                </span>
              </label>
            )}

            <label className="auth-field">
              <span className="auth-label">{a.password}</span>
              <span className="auth-input">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  placeholder={a.passwordPh}
                  data-testid="auth-password"
                  maxLength={64}
                />
                <button
                  type="button"
                  className="auth-eye"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? a.hidePw : a.showPw}
                  data-testid="auth-toggle-password"
                >
                  <EyeIcon off={showPassword} />
                </button>
              </span>
              {mode === 'register' && (
                <div className="auth-strength" data-level={strength.level} aria-live="polite">
                  <span className="auth-strength-bars" aria-hidden="true"><i /><i /><i /></span>
                  <span className="auth-strength-text">
                    {strength.level === 0 ? a.strengthHint : a.strengthLabel(strength.label)}
                  </span>
                </div>
              )}
            </label>

            {mode === 'register' && (
              <label className="auth-field">
                <span className="auth-label">{a.confirm}</span>
                <span className={'auth-input' + (confirmBad ? ' is-bad' : '')}>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={confirm}
                    onChange={(event) => setConfirm(event.target.value)}
                    autoComplete="new-password"
                    placeholder={a.confirmPh}
                    data-testid="auth-confirm"
                    maxLength={64}
                  />
                  <button
                    type="button"
                    className="auth-eye"
                    onClick={() => setShowPassword((value) => !value)}
                    aria-label={showPassword ? a.hidePw : a.showPw}
                  >
                    <EyeIcon off={showPassword} />
                  </button>
                </span>
              </label>
            )}

            {error && (
              <div className="auth-error" role="alert" data-testid="auth-error" key={error}>
                <span>{error}</span>
              </div>
            )}

            <button type="submit" className="btn btn-primary auth-submit" disabled={busy} data-testid="auth-submit">
              {busy ? (
                <>
                  <span className="auth-spinner" aria-hidden="true" />
                  <span>{a.busy}</span>
                </>
              ) : (
                <span>{mode === 'login' ? a.submitLogin : a.submitRegister}</span>
              )}
            </button>
          </form>

          <p className="auth-switch">
            {mode === 'login' ? (
              <>
                <span>{a.switchAskRegister}</span>
                <button
                  type="button"
                  className="auth-switch-btn"
                  disabled={busy}
                  onClick={() => switchMode('register')}
                  data-testid="auth-to-register"
                >
                  {a.switchRegister}
                </button>
              </>
            ) : (
              <>
                <span>{a.switchAskLogin}</span>
                <button
                  type="button"
                  className="auth-switch-btn"
                  disabled={busy}
                  onClick={() => switchMode('login')}
                  data-testid="auth-to-login"
                >
                  {a.switchLogin}
                </button>
              </>
            )}
          </p>

          <button type="button" className="auth-home-link" onClick={onBack} data-testid="auth-back">
            {app.backHome}
          </button>
        </section>
      </main>
    </div>
  )
}
