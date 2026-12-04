import type { EditDraft } from './assistantEdits'

export interface SkillFinding {
  disposition: 'issue' | 'confirm'
  object: string
  message: string
  evidence: string
  evidence_source: 'draft' | 'description'
}
export interface SkillReport {
  skillId: string
  findings: SkillFinding[]
  source: EditDraft
  kind: 'er' | 'usecase' | 'sequence'
  sourceText: string
  token?: string
}
export function readSkillFindings(value: unknown): SkillFinding[] | null {
  if (!Array.isArray(value) || value.length > 6) return null
  if (!value.every(f => f && ['issue', 'confirm'].includes(f.disposition)
    && ['draft', 'description'].includes(f.evidence_source)
    && ['object', 'message', 'evidence'].every(k => typeof f[k] === 'string' && f[k].length > 0 && f[k].length <= 300))) return null
  return value
}
export function reportIsCurrent(report: SkillReport, source: EditDraft | undefined, kind: string,
  sourceText: string, token?: string): boolean {
  return report.source === source && report.kind === kind && report.sourceText === sourceText && report.token === token
}
export function reviewTargets(source: EditDraft, name: string): Array<{ id: string; label: string }> {
  if ('participants' in source) {
    const result: Array<{ id: string; label: string }> = []
    for (const node of source.participants) {
      if (node.name === name) result.push({ id: node.id, label: `参与者：${node.name}` })
    }
    for (const [index, message] of source.messages.entries()) {
      if (message.label === name) result.push({ id: message.id, label: `消息 ${index + 1}：${message.label}` })
    }
    return result
  }
  const groups = 'entities' in source
    ? [{ items: source.entities, label: '实体' }, { items: source.relations, label: '联系' }]
    : [{ items: source.actors, label: '参与者' }, { items: source.useCases, label: '用例' }]
  const result: Array<{ id: string; label: string }> = []
  for (const group of groups) for (const node of group.items) {
    if (node.name === name) result.push({ id: node.id, label: `${group.label}：${node.name}` })
    if ('attrs' in node && Array.isArray(node.attrs)) for (const attr of node.attrs) {
      if (attr.name === name) result.push({ id: attr.id, label: `${group.label} ${node.name} 的属性：${attr.name}` })
    }
  }
  return result
}
