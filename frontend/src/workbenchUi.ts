/** 滚到预览区，样例/导入成功后的统一动作 */
export function scrollToPreview() {
  document.getElementById('preview-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
