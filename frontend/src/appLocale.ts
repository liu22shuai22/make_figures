import { buildCopy, type AppSchema } from './locales/build'
import { appCodeFns } from './locales/codeFns'
import enApp from './locales/en/app.json'
import schema from './locales/app.schema.json'
import zhApp from './locales/zh/app.json'
import type { AppCopy } from './locales/appCopy.types'

export type { AppCopy }

/** 文案原文：locales/{zh,en}/app.json；带变量的条目由 app.schema.json 声明参数。 */
export const appSchema = schema as unknown as AppSchema
export const appJson = { zh: zhApp, en: enApp } as const

export function buildAppCopy(tree: unknown): AppCopy {
  return buildCopy<AppCopy>(tree, appSchema, appCodeFns)
}

export const appCopy: { zh: AppCopy; en: AppCopy } = {
  zh: buildAppCopy(zhApp),
  en: buildAppCopy(enApp),
}
