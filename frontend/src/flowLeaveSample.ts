import type { AppCopy } from './locales/appCopy.types'
import type { FlowSpec } from './flowSpec'

/** Leave-approval demo flow; labels come from locale bundles. */
export function leaveSampleFlow(flow: AppCopy['flow']): FlowSpec {
  const k = flow.nodeKinds
  return {
    title: flow.leaveApproval,
    nodes: [
      { id: 'n1', type: 'start', label: k.start },
      { id: 'n2', type: 'process', label: flow.leaveSampleSubmit },
      { id: 'n3', type: 'decision', label: flow.leaveSampleDecision },
      { id: 'n4', type: 'process', label: flow.leaveSampleArchive },
      { id: 'n5', type: 'process', label: flow.leaveSampleRevise },
      { id: 'n6', type: 'end', label: k.end },
    ],
    edges: [
      { from: 'n1', to: 'n2', label: '' },
      { from: 'n2', to: 'n3', label: '' },
      { from: 'n3', to: 'n4', label: flow.leaveSampleYes },
      { from: 'n3', to: 'n5', label: flow.leaveSampleNo },
      { from: 'n5', to: 'n3', label: '' },
      { from: 'n4', to: 'n6', label: '' },
    ],
  }
}

export function leaveSampleDescribe(flow: AppCopy['flow']): string {
  return flow.leaveSampleDescribe
}