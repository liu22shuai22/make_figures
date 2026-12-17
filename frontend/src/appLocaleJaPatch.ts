import { appCopy } from './appLocale'
import { mapLocaleStrings } from './localeStrings'
import enJa from './generated/enJa.json'

export const appLocaleJaPatch = mapLocaleStrings(appCopy.en, (text) => {
  const mapped = (enJa as Record<string, string>)[text]
  return mapped ?? text
})