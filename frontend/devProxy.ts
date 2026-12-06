import type { ProxyOptions } from 'vite'

/** Forward truncated upstream responses as a disconnected response to the browser. */
export const closeTruncatedResponse: NonNullable<ProxyOptions['configure']> = (proxy) => {
  proxy.on('proxyRes', (upstream, _request, downstream) => {
    const disconnect = () => {
      if (!upstream.complete && !downstream.destroyed) downstream.destroy()
    }
    upstream.once('aborted', disconnect)
    upstream.once('error', disconnect)
    upstream.once('close', disconnect)
  })
}
