import type { Notice } from './workbenchTypes'

/** 滚到预览区，样例/导入成功后的统一动作 */
export function scrollToPreview() {
  document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/**
 * 载入某种图草稿的共用骨架：忙锁 → 可选确认 → apply → 可选渲染 → notice。
 * 生成流水线不走这里。
 */
export async function loadKindDraft(opts: {
  busy: { generatingRef: { current: boolean }; submitting: { current: boolean } }
  empty: boolean
  confirm?: () => boolean
  onCancel?: () => void
  apply: () => void
  render?: () => Promise<boolean>
  notice: (rendered: boolean) => Notice
  setNotice: (notice: Notice) => void
}): Promise<boolean> {
  if (opts.busy.generatingRef.current || opts.busy.submitting.current) return false
  if (!opts.empty) {
    if (opts.confirm && !opts.confirm()) {
      opts.onCancel?.()
      return false
    }
  }
  opts.apply()
  const rendered = opts.render ? await opts.render() : false
  opts.setNotice(opts.notice(rendered))
  return true
}
