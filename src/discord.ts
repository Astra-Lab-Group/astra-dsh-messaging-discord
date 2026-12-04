/**
 * The Discord adapter.
 *
 * Receiving goes through the Gateway WebSocket (HELLO, heartbeat, IDENTIFY,
 * MESSAGE_CREATE); sending is one REST call. The adapter buffers inbound
 * messages and hands them to the messaging core on poll; it keeps no session.
 */

import type { InboundMessage, PlatformAdapter } from '@astra-lab-group/astra-dsh-messaging-core'

export interface DiscordOptions {
  /** Bot token. Never logged. */
  readonly token: string
  /** Gateway URL; tests point this at a local server. */
  readonly gatewayUrl?: string
  /** REST base; tests point this at a local server. */
  readonly apiBaseUrl?: string
  /** Gateway intents; defaults to guild messages, direct messages and message content. */
  readonly intents?: number
  /** Discord's per-message cap. */
  readonly messageLimit?: number
}

interface GatewayPayload {
  op: number
  t?: string
  d?: unknown
  s?: number
}

interface MessageCreate {
  id: string
  channel_id: string
  content?: string
  author?: { id: string; bot?: boolean }
}

const DEFAULT_GATEWAY = 'wss://gateway.discord.gg/?v=10&encoding=json'
const DEFAULT_API = 'https://discord.com/api/v10'
/** GUILD_MESSAGES | DIRECT_MESSAGES | MESSAGE_CONTENT */
const DEFAULT_INTENTS = (1 << 9) | (1 << 12) | (1 << 15)

export class DiscordAdapter implements PlatformAdapter {
  readonly protocol = 'discord'
  readonly messageLimit: number
  readonly #token: string
  readonly #gatewayUrl: string
  readonly #apiBase: string
  readonly #intents: number
  readonly #buffer: InboundMessage[] = []
  #socket: WebSocket | undefined
  #heartbeat: ReturnType<typeof setInterval> | undefined
  #selfId: string | undefined

  constructor(options: DiscordOptions) {
    if (options.token.trim().length === 0) throw new Error('discord: token is empty')
    this.#token = options.token
    this.#gatewayUrl = options.gatewayUrl ?? DEFAULT_GATEWAY
    this.#apiBase = (options.apiBaseUrl ?? DEFAULT_API).replace(/\/$/, '')
    this.#intents = options.intents ?? DEFAULT_INTENTS
    this.messageLimit = options.messageLimit ?? 2000
  }

  /** Open the gateway and keep it open until the signal aborts. */
  async connect(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted === true) throw new Error('discord: aborted before connect')
    const socket = new WebSocket(this.#gatewayUrl)
    this.#socket = socket
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true })
      socket.addEventListener('error', () => reject(new Error('discord: gateway connection failed')), { once: true })
    })
    socket.addEventListener('message', (event: MessageEvent) => {
      this.#handlePayload(JSON.parse(String(event.data)) as GatewayPayload)
    })
    signal?.addEventListener('abort', () => this.close(), { once: true })
  }

  #handlePayload(payload: GatewayPayload): void {
    if (payload.op === 10) {
      const hello = payload.d as { heartbeat_interval?: number }
      const interval = hello.heartbeat_interval ?? 41_250
      this.#heartbeat = setInterval(() => {
        this.#socket?.send(JSON.stringify({ op: 1, d: null }))
      }, interval)
      this.#socket?.send(
        JSON.stringify({
          op: 2,
          d: {
            token: this.#token,
            intents: this.#intents,
            properties: { os: 'linux', browser: 'astra-harness', device: 'astra-harness' },
          },
        }),
      )
      return
    }
    if (payload.t === 'READY') {
      const ready = payload.d as { user?: { id?: string } }
      this.#selfId = ready.user?.id
      return
    }
    if (payload.t === 'MESSAGE_CREATE') {
      const message = payload.d as MessageCreate
      if (message.author?.bot === true) return
      if (message.author?.id !== undefined && message.author.id === this.#selfId) return
      if (typeof message.content !== 'string' || message.content.length === 0) return
      this.#buffer.push({
        conversation: message.channel_id,
        updateId: message.id,
        sender: message.author?.id ?? message.channel_id,
        text: message.content,
      })
    }
  }

  async poll(signal?: AbortSignal): Promise<InboundMessage[]> {
    if (signal?.aborted === true) return []
    const drained = this.#buffer.splice(0, this.#buffer.length)
    return drained
  }

  async send(channelId: string, text: string): Promise<void> {
    const response = await fetch(`${this.#apiBase}/channels/${channelId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bot ${this.#token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ content: text }),
    })
    if (!response.ok) {
      throw new Error(`discord send: ${response.status} ${await response.text()}`)
    }
  }

  close(): void {
    if (this.#heartbeat !== undefined) clearInterval(this.#heartbeat)
    this.#heartbeat = undefined
    this.#socket?.close()
    this.#socket = undefined
  }
}
