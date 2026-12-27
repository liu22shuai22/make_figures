import type { AppCopy } from './locales/appCopy.types'

/** Whether an API/workbench error message should offer a sign-in link. */
export function errorSuggestsLogin(error: string, app: AppCopy): boolean {
  const text = error.trim()
  if (!text) return false
  if (text.includes(app.needLogin) || text.includes(app.goLogin)) return true
  return /sign\s*in/i.test(text)
}