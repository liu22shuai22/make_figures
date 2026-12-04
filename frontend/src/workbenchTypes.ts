import { ApiError, reviewUseCaseSpec } from './api'
import type { UseCaseReviewOutcome } from './components/UseCaseReviewPanel'
import { SAMPLE_JSON } from './sample'
import { parseSpec } from './spec'
import { EMPTY_SEQUENCE_SPEC, parseSequenceSpec } from './sequenceSpec'
import { SEQUENCE_SAMPLE_JSON } from './sequenceSample'
import { EMPTY_USECASE_SPEC, parseUseCaseSpec, toUseCaseJson } from './usecaseSpec'
import { USECASE_SAMPLE_JSON } from './usecaseSample'
import type { SequenceSpecDraft, SpecDraft, UseCaseSpecDraft } from './types'

export interface Notice {
  title: string
  items: string[]
  /** 提示条上的快捷入口，例如生成成功后的「查看生成结果」 */
  action?: { label: string; run: () => void }
}

export interface DraftReview {
  draft: UseCaseSpecDraft
  text: string
  outcome: UseCaseReviewOutcome | null
}

/** 工作台顶部失败条：按类型决定是否露出渠道/登录入口 */
export interface WorkbenchError {
  title: string
  detail: string
  action?: 'channel' | 'login'
  /** 右侧仍保留上一次成功预览 */
  keptPreview?: boolean
}

export const EMPTY_SPEC: SpecDraft = { title: '', entities: [], relations: [] }

export async function requestUseCaseReview(
  text: string,
  draft: UseCaseSpecDraft,
  token: string,
  unavailable: string,
): Promise<UseCaseReviewOutcome> {
  try {
    return await reviewUseCaseSpec(text, toUseCaseJson(draft), token)
  } catch (error) {
    return { status: 'error', detail: error instanceof ApiError ? error.message : unavailable }
  }
}

export function readSample(): { spec: SpecDraft; notices: string[] } {
  const parsed = parseSpec(SAMPLE_JSON)
  if (parsed.ok) return { spec: parsed.spec, notices: parsed.notices }
  return { spec: EMPTY_SPEC, notices: [] }
}

export function readUseCaseSample(): { spec: UseCaseSpecDraft; notices: string[] } {
  const parsed = parseUseCaseSpec(USECASE_SAMPLE_JSON)
  if (parsed.ok) return { spec: parsed.spec, notices: parsed.notices }
  return { spec: EMPTY_USECASE_SPEC, notices: [] }
}

export function readSequenceSample(): { spec: SequenceSpecDraft; notices: string[] } {
  const parsed = parseSequenceSpec(SEQUENCE_SAMPLE_JSON)
  if (parsed.ok) return { spec: parsed.spec, notices: parsed.notices }
  return { spec: EMPTY_SEQUENCE_SPEC, notices: [] }
}
