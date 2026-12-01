import type { SkillFinding } from './assistantReview'

export interface Acceptance {
  status: 'accepted' | 'needs_confirm' | 'rejected_structure'
  findings: SkillFinding[]
  scope: string
}
export interface LayoutQuality {
  overlaps: number | null
  hits: number | null
  crossings: number | null
  labelConflicts: number | null
}
export function readAcceptance(value: unknown): Acceptance | undefined {
  const v = value as Acceptance | null
  if (!v || !['accepted', 'needs_confirm', 'rejected_structure'].includes(v.status) ||
      !Array.isArray(v.findings) || typeof v.scope !== 'string') return undefined
  if (!v.findings.every(f => f && ['issue', 'confirm'].includes(f.disposition) &&
      ['draft', 'description'].includes(f.evidence_source) &&
      ['object', 'message', 'evidence'].every(k => typeof f[k as keyof SkillFinding] === 'string' && f[k as keyof SkillFinding].length > 0))) return undefined
  return v
}
export function readLayoutQuality(value: unknown): LayoutQuality | undefined {
  const v = value as LayoutQuality | null
  if (!v || !['overlaps', 'hits', 'crossings', 'labelConflicts'].every(k =>
    v[k as keyof LayoutQuality] === null || (typeof v[k as keyof LayoutQuality] === 'number' &&
    Number.isFinite(v[k as keyof LayoutQuality]) && (v[k as keyof LayoutQuality] as number) >= 0))) return undefined
  return v
}
export function hasLayoutConflicts(value?: LayoutQuality): boolean {
  return !!value && Object.values(value).some(n => n !== null && n > 0)
}
