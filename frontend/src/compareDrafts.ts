import type { CompareKind, CompareOutcome } from './compareGenerate'
import type { FlowSpec } from './flowSpec'
import type { CompareAdoptBundle, RenderResult, RenderStyle } from './types'
import type { FlowPositions } from './flowLayout'

export function firstError(issues: { level: string; message: string }[]) {
  return issues.find((issue) => issue.level === 'error')?.message
}

export type CompareDraft = {
  title: string
  imageUrl?: string
  flow?: FlowSpec
  positions?: FlowPositions
  style?: RenderStyle
  error?: string
  capture?: (token: string, signal: AbortSignal) => Promise<CompareOutcome>
  render?: (token: string, signal: AbortSignal) => Promise<{ overview: RenderResult['overview'] }>
}
export type CompareDrafts = Partial<Record<CompareKind, CompareDraft>>
export type CompareReader = () => CompareDrafts

export function draftPreview(title: string, signature: string, result: RenderResult | null,
  issues: { level: string; message: string }[], render: CompareDraft['render']): CompareDraft {
  return { title, error: firstError(issues), render,
    imageUrl: result && result.signature === `${signature}|${result.format}` ? result.overview.url : undefined }
}

export function singleAdoption(outcome: CompareOutcome, text: string) {
  const bundle: CompareAdoptBundle = { describe: { [outcome.kind]: text } }
  if (outcome.kind === 'flow') return { bundle, flow: outcome.spec }
  if (outcome.manual) bundle.manual = { [outcome.kind]: outcome.manual }
  const { kind, spec, result } = outcome
  if (kind === 'er') bundle.er = { spec, result }
  if (kind === 'sequence') bundle.sequence = { spec, result }
  if (kind === 'usecase') bundle.usecase = { spec, result }
  return { bundle, flow: undefined }
}
