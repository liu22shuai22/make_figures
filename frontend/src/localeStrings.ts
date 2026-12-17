import type { Locale } from './locale'

/** 递归转换文案对象中的字符串（函数返回值若是字符串也会转换） */
export function mapLocaleStrings<T>(value: T, map: (text: string) => string): T {
  if (typeof value === 'string') return map(value) as T
  if (typeof value === 'function') {
    return ((...args: unknown[]) => {
      const out = (value as (...a: unknown[]) => unknown)(...args)
      return typeof out === 'string' ? map(out) : out
    }) as T
  }
  if (Array.isArray(value)) return value.map((item) => mapLocaleStrings(item, map)) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(value)) {
      out[key] = mapLocaleStrings(child, map)
    }
    return out as T
  }
  return value
}

import { Converter } from 'opencc-js/cn2t'

const toHantConverter = Converter({ from: 'cn', to: 'tw' })

export function toHant(text: string): string {
  return toHantConverter(text)
}

export function deepMerge<T extends Record<string, unknown>>(base: T, patch: Partial<T>): T {
  const out: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    const prev = out[key]
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      prev &&
      typeof prev === 'object' &&
      !Array.isArray(prev)
    ) {
      out[key] = deepMerge(prev as Record<string, unknown>, value as Record<string, unknown>)
    } else {
      out[key] = value
    }
  }
  return out as T
}

/** 内联中英（及可选日文）文案：简中 / 繁中 / 日 / 英 */
export function uiText(locale: Locale, zh: string, en: string, ja?: string): string {
  if (locale === 'en') return en
  if (locale === 'ja') return ja ?? en
  if (locale === 'zh-Hant') return toHant(zh)
  return zh
}

export function dateLocaleTag(locale: Locale): string {
  switch (locale) {
    case 'zh':
      return 'zh-CN'
    case 'zh-Hant':
      return 'zh-TW'
    case 'ja':
      return 'ja-JP'
    default:
      return 'en'
  }
}

export function htmlLangAttr(locale: Locale): string {
  switch (locale) {
    case 'zh':
      return 'zh-CN'
    case 'zh-Hant':
      return 'zh-Hant'
    case 'ja':
      return 'ja'
    default:
      return 'en'
  }
}

export function isChineseLocale(locale: Locale): boolean {
  return locale === 'zh' || locale === 'zh-Hant'
}

/** 助手 / 发现问卷等仍只认 zh|en 的后端字段 */
export function assistantApiLocale(locale: Locale): 'zh' | 'en' {
  return locale === 'en' || locale === 'ja' ? 'en' : 'zh'
}

export type DiscoveryLocale = Locale

export function normalizeDiscoveryLocale(locale: string): DiscoveryLocale {
  if (locale === 'zh-Hant' || locale === 'ja' || locale === 'en') return locale
  return 'zh'
}