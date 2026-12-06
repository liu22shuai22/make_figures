import { createServer as createHttpServer } from 'node:http'
import { once } from 'node:events'
import { createServer } from 'vite'
import { expect, it } from 'vitest'
import { closeTruncatedResponse } from '../devProxy'

it('disconnects truncated upstream bodies promptly and permits a subsequent request', async () => {
  const upstream = createHttpServer((request, response) => {
    if (request.url === '/complete') {
      response.end('complete')
      return
    }
    response.writeHead(200, { 'Content-Length': '100' })
    response.write('partial')
    setTimeout(() => response.destroy(), 20)
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const address = upstream.address() as { port: number }
  const vite = await createServer({
    configFile: false,
    server: {
      host: '127.0.0.1', port: 0,
      proxy: { '/': { target: `http://127.0.0.1:${address.port}`, configure: closeTruncatedResponse } },
    },
  })
  try {
    await vite.listen()
    const port = (vite.httpServer!.address() as { port: number }).port
    const response = await fetch(`http://127.0.0.1:${port}/truncated`)
    await expect(response.text()).rejects.toThrow()
    expect(await (await fetch(`http://127.0.0.1:${port}/complete`)).text()).toBe('complete')
  } finally {
    await vite.close()
    upstream.closeAllConnections()
    await new Promise<void>((resolve) => upstream.close(() => resolve()))
  }
}, 10_000)
