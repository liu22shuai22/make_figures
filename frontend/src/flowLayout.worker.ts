import { layoutFlow } from './flowLayout'
import type { FlowSpec } from './flowSpec'

self.onmessage = (event: MessageEvent<{ spec: FlowSpec; fontSize: number }>) => {
  self.postMessage(layoutFlow(event.data.spec, event.data.fontSize))
}
