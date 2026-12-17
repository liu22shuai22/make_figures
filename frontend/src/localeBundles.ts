import { appCopy, appJson, buildAppCopy, type AppCopy } from './appLocale'
import type { Locale } from './locale'
import { welcomeCopy } from './locale'
import type { WelcomeCopy } from './locale'
import jaApp from './locales/ja/app.json'
import jaWelcome from './locales/ja/welcome.json'
import { deepMerge, mapLocaleStrings, toHant } from './localeStrings'

const welcomeZhHant = mapLocaleStrings(welcomeCopy.zh, toHant) as WelcomeCopy
// 日文是覆盖层：locales/ja/*.json 里没写的条目回退到英文
const welcomeJa = deepMerge(
  welcomeCopy.en as Record<string, unknown>,
  jaWelcome as Record<string, unknown>,
) as WelcomeCopy

const appZhHant = mapLocaleStrings(appCopy.zh, toHant) as AppCopy
const appJa = buildAppCopy(
  deepMerge(appJson.en as Record<string, unknown>, jaApp as Record<string, unknown>),
)

export function resolveWelcome(locale: Locale): WelcomeCopy {
  switch (locale) {
    case 'zh':
      return welcomeCopy.zh
    case 'zh-Hant':
      return welcomeZhHant
    case 'ja':
      return welcomeJa
    default:
      return welcomeCopy.en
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
