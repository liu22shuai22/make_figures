import { layoutFlow, type FlowPositions } from './flowLayout'
import type { FlowSpec } from './flowSpec'

self.onmessage = (event: MessageEvent<{ spec: FlowSpec; fontSize: number; positions?: FlowPositions }>) => {
  self.postMessage(layoutFlow(event.data.spec, event.data.fontSize, event.data.positions))
}
