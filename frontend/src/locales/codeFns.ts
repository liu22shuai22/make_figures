/** 与语言无关的格式化函数：各语言共用，不放进 JSON 文案。 */
export const appCodeFns = {
  'assistant/recordDuration': (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`),
}
