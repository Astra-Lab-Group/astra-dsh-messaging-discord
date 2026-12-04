import {
  Allowlist,
  ConversationQueue,
  FileCursorStore,
  hostPort,
  runConnectLoop,
  type HostLike,
} from '@astra-lab-group/astra-dsh-messaging-core'
import { DiscordAdapter } from './discord.js'

export interface ContextLike {
  readonly protocolHost: HostLike
  effect(register: () => () => void): void
  logger?: { error(...args: unknown[]): void }
}

export interface DiscordPluginConfig {
  readonly token: string
  readonly allowlist?: readonly string[]
  readonly cursorFile?: string
  /** Buffer poll interval, in milliseconds. */
  readonly intervalMs?: number
  readonly reconnectMs?: number
  /** Overrides for tests and mocks. */
  readonly gatewayUrl?: string
  readonly apiBaseUrl?: string
  readonly intents?: number
}

export const inject = ['protocolHost']

export function apply(ctx: ContextLike, config: DiscordPluginConfig): void {
  const adapter = new DiscordAdapter({
    token: config.token,
    ...(config.gatewayUrl === undefined ? {} : { gatewayUrl: config.gatewayUrl }),
    ...(config.apiBaseUrl === undefined ? {} : { apiBaseUrl: config.apiBaseUrl }),
    ...(config.intents === undefined ? {} : { intents: config.intents }),
  })
  const cursor = new FileCursorStore(config.cursorFile ?? '.astra/discord-cursor.json')
  const queue = new ConversationQueue()
  const controller = new AbortController()
  ctx.effect(() => () => {
    controller.abort()
    adapter.close()
  })
  void runConnectLoop(adapter, {
    allowlist: new Allowlist(config.allowlist ?? []),
    cursor,
    queue,
    host: hostPort(ctx.protocolHost),
    ...(config.intervalMs === undefined ? {} : { intervalMs: config.intervalMs }),
    ...(config.reconnectMs === undefined ? {} : { reconnectMs: config.reconnectMs }),
    signal: controller.signal,
    onError: (error) => {
      const logger = ctx.logger
      if (logger !== undefined) logger.error('[discord]', error)
      else console.error('[discord]', error)
    },
  })
}

export default apply
