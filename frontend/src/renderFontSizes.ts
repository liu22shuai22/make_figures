import type { AppCopy } from './locales/appCopy.types'

/** Point sizes offered in workbench / flow preview style pickers. */
export const RENDER_FONT_SIZE_VALUES = [9, 10.5, 12, 14, 16, 18] as const

export function renderFontSizeOptions(panel: AppCopy['previewPanel']): Array<[number, string]> {
  return [
    [9, panel.fontSize9],
    [10.5, panel.fontSize105],
    [12, panel.fontSize12],
    [14, panel.fontSize14],
    [16, panel.fontSize16],
    [18, panel.fontSize18],
  ]
}