import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer } from 'ws'
import { afterEach, describe, expect, it } from 'vitest'
import { DiscordAdapter } from '../src/discord.js'

let running: Server | undefined
let gateway: WebSocketServer | undefined

afterEach(() => {
  gateway?.close()
  gateway = undefined
  running?.close()
  running = undefined
})

describe('the Discord adapter against a mock gateway and REST API', () => {
  it('identifies, receives a human message and ignores a bot message', async () => {
    const server = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ id: '1' }))
    })
    running = server
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const { port } = server.address() as AddressInfo

    gateway = new WebSocketServer({ server })
    gateway.on('connection', (socket) => {
      socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 1000 } }))
      socket.on('message', (raw) => {
        const payload = JSON.parse(String(raw)) as { op: number }
        if (payload.op !== 2) return
        socket.send(JSON.stringify({ op: 0, t: 'READY', s: 1, d: { user: { id: 'bot-1' } } }))
        socket.send(
          JSON.stringify({
            op: 0,
            t: 'MESSAGE_CREATE',
            s: 2,
            d: { id: '1200000000000000001', channel_id: 'chan-1', content: 'hello', author: { id: 'user-1' } },
          }),
        )
        socket.send(
          JSON.stringify({
            op: 0,
            t: 'MESSAGE_CREATE',
            s: 3,
            d: { id: '1200000000000000002', channel_id: 'chan-1', content: 'bot noise', author: { id: 'bot-2', bot: true } },
          }),
        )
      })
    })

    const adapter = new DiscordAdapter({
      token: 'test-token',
      gatewayUrl: `ws://127.0.0.1:${port}/?v=10`,
      apiBaseUrl: `http://127.0.0.1:${port}`,
    })
    await adapter.connect()
    await new Promise((resolve) => setTimeout(resolve, 200))
    const messages = await adapter.poll()
    adapter.close()

    expect(messages).toEqual([
      { conversation: 'chan-1', updateId: '1200000000000000001', sender: 'user-1', text: 'hello' },
    ])
  })

  it('delivers a message through the REST endpoint', async () => {
    const bodies: unknown[] = []
    const server = createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => {
        body += chunk
      })
      req.on('end', () => {
        bodies.push(JSON.parse(body))
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: '99' }))
      })
    })
    running = server
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const { port } = server.address() as AddressInfo
    const adapter = new DiscordAdapter({ token: 'test-token', apiBaseUrl: `http://127.0.0.1:${port}` })
    await adapter.send('chan-1', 'deliver this')
    expect(bodies).toEqual([{ content: 'deliver this' }])
  })

  it('refuses to construct without a token', () => {
    expect(() => new DiscordAdapter({ token: ' ' })).toThrow(/token is empty/)
  })
})
