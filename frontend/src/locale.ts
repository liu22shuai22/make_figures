import { LOCALE_STORAGE_KEY } from './brandStorage'
import { htmlLangAttr } from './localeStrings'
import enWelcome from './locales/en/welcome.json'
import zhWelcome from './locales/zh/welcome.json'

export type Locale = 'zh' | 'zh-Hant' | 'ja' | 'en'

const LOCALE_VALUES: Locale[] = ['zh', 'zh-Hant', 'ja', 'en']

/** 默认中文；用户选过就按记录的来 */
export function readLocale(): Locale {
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY)
    if (saved && LOCALE_VALUES.includes(saved as Locale)) return saved as Locale
  } catch {
    /* 隐私模式忽略 */
  }
  return 'zh'
}

export function applyLocale(locale: Locale, persist = true) {
  document.documentElement.setAttribute('lang', htmlLangAttr(locale))
  if (!persist) return
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  } catch {
    /* 写不进去不影响本次显示 */
  }
}

type RawWelcome = typeof zhWelcome
export type SceneKind = 'er' | 'usecase' | 'sequence' | 'flow'

/** JSON 里 scene.kind 只是字符串，这里收窄回四种图种。 */
export type WelcomeCopy = Omit<RawWelcome, 'scenes'> & {
  scenes: Array<Omit<RawWelcome['scenes'][number], 'kind'> & { kind: SceneKind }>
}

/** 欢迎页文案原文在 locales/{zh,en}/welcome.json；繁体与日文由 localeBundles 派生。 */
export const welcomeCopy: { zh: WelcomeCopy; en: WelcomeCopy } = {
  zh: zhWelcome as WelcomeCopy,
  en: enWelcome as WelcomeCopy,
}
