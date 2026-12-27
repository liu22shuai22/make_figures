import { readLocale } from './locale'
import { resolveApp } from './localeBundles'
import type { AppCopy } from './locales/appCopy.types'

/** Locale-aware HTTP client messages for api.ts (reads stored UI locale). */
export function clientCopy(): AppCopy['client'] {
  return resolveApp(readLocale()).client
}