import type { BusinessModel } from './compareBusiness'
import { firstError } from './compareDrafts'
import {
  generateFlowSpec,
  generateSequenceSpec,
  generateSpec,
  generateUseCaseSpec,
  renderSequenceSpec,
  renderSpec,
  renderUseCaseSpec,
} from './api'
import { asFlowSpec, type FlowSpec } from './flowSpec'
import { parseSequenceSpec, signatureOfSequence, toSequenceJson, validateSequenceSpec } from './sequenceSpec'
import { parseSpec, signatureOf, toJsonSpec, validateSpec } from './spec'
import {
  DEFAULT_RENDER_STYLE,
  type RenderResult,
  type SequenceSpecDraft,
  type SpecDraft,
  type UseCaseSpecDraft,
} from './types'
import { parseUseCaseSpec, signatureOfUseCase, toUseCaseJson, validateUseCaseSpec } from './usecaseSpec'

export type CompareKind = 'er' | 'usecase' | 'sequence' | 'flow'

export type CompareOutcome =
  | { kind: 'er'; spec: SpecDraft; result: RenderResult }
  | { kind: 'usecase'; spec: UseCaseSpecDraft; result: RenderResult }
  | { kind: 'sequence'; spec: SequenceSpecDraft; result: RenderResult }
  | { kind: 'flow'; spec: FlowSpec }

function renderResult(signature: string, response: { overview: RenderResult['overview']; entities: RenderResult['entities']; layout?: RenderResult['layout'] }): RenderResult {
  return {
    style: { ...DEFAULT_RENDER_STYLE },
    format: 'png',
    ratio: 'auto',
    signature: `${signature}|png`,
    renderedAt: Date.now(),
    overview: response.overview,
    entities: response.entities,
    layout: response.layout,
  }
}

export async function generateCompareKind(
  kind: CompareKind,
  text: string,
  token: string,
  signal: AbortSignal,
  business: BusinessModel,
  onPhase: (phase: 'generating' | 'rendering') => void,
): Promise<CompareOutcome> {
  onPhase('generating')
  if (kind === 'er') {
    const generated = await generateSpec(text, token, signal, business)
    const parsed = parseSpec(generated.spec)
    if (!parsed.ok) throw new Error(parsed.error)
    const blocked = firstError(validateSpec(parsed.spec))
    if (blocked) throw new Error(blocked)
    onPhase('rendering')
    const rendered = await renderSpec(toJsonSpec(parsed.spec), 'png', 'auto', token, DEFAULT_RENDER_STYLE, signal)
    return { kind, spec: parsed.spec, result: renderResult(signatureOf(parsed.spec), rendered) }
  }
  if (kind === 'usecase') {
    const generated = await generateUseCaseSpec(text, token, signal, business)
    const parsed = parseUseCaseSpec(generated.spec)
    if (!parsed.ok) throw new Error(parsed.error)
    const blocked = firstError(validateUseCaseSpec(parsed.spec))
    if (blocked) throw new Error(blocked)
    onPhase('rendering')
    const rendered = await renderUseCaseSpec(toUseCaseJson(parsed.spec), 'png', 'auto', token, DEFAULT_RENDER_STYLE, signal)
    return { kind, spec: parsed.spec, result: renderResult(signatureOfUseCase(parsed.spec), rendered) }
  }
  if (kind === 'sequence') {
    const generated = await generateSequenceSpec(text, token, signal, business)
    const parsed = parseSequenceSpec(generated.spec)
    if (!parsed.ok) throw new Error(parsed.error)
    const blocked = firstError(validateSequenceSpec(parsed.spec))
    if (blocked) throw new Error(blocked)
    onPhase('rendering')
    const rendered = await renderSequenceSpec(toSequenceJson(parsed.spec), 'png', 'auto', token, DEFAULT_RENDER_STYLE, signal)
    return { kind, spec: parsed.spec, result: renderResult(signatureOfSequence(parsed.spec), rendered) }
  }
  const generated = await generateFlowSpec(text, token, signal, business)
  const spec = asFlowSpec(generated.spec)
  if (!spec) throw new Error('流程图规格无效')
  return { kind: 'flow', spec }
}
