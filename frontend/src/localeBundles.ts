import { appCopy, type AppCopy } from './appLocale'
import { appLocaleJaPatch } from './appLocaleJaPatch'
import type { Locale } from './locale'
import { welcomeCopy } from './locale'
import type { WelcomeCopy } from './locale'
import { welcomeJaOverrides } from './welcomeJaOverrides'
import { deepMerge, mapLocaleStrings, toHant } from './localeStrings'

const welcomeZhHant = mapLocaleStrings(welcomeCopy.zh, toHant) as WelcomeCopy
const welcomeJa = deepMerge(
  welcomeCopy.en as Record<string, unknown>,
  welcomeJaOverrides as Record<string, unknown>,
) as WelcomeCopy

const appZhHant = mapLocaleStrings(appCopy.zh, toHant) as AppCopy
const appJa = deepMerge(
  appCopy.en as Record<string, unknown>,
  appLocaleJaPatch as Record<string, unknown>,
) as AppCopy

export function resolveWelcome(locale: Locale): WelcomeCopy {
  switch (locale) {
    case 'zh':
      return welcomeCopy.zh
    case 'zh-Hant':
      return welcomeZhHant
    case 'ja':
      return welcomeJa
    default:
      return welcomeCopy.en as unknown as WelcomeCopy
  }
}

export function resolveApp(locale: Locale): AppCopy {
  switch (locale) {
    case 'zh':
      return appCopy.zh
    case 'zh-Hant':
      return appZhHant
    case 'ja':
      return appJa
    default:
      return appCopy.en
  }
}