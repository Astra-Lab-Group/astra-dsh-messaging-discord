# Discord adapter

Status: contract. Scope: map the Discord bot API onto the messaging core.

- Receiving: Gateway WebSocket (HELLO, heartbeat, IDENTIFY, `MESSAGE_CREATE`); the adapter buffers messages and the core drains them on poll.
- Sending: one REST call per chunk to `/channels/{id}/messages`.
- Discord snowflakes travel as strings; the core compares them as big integers, so no precision is lost.
- Messages from bots (including the adapter's own echoes) are ignored.
- **Real-connection verification: not performed.** The suite runs against a local mock gateway and REST server.
- The token comes from `DISCORD_BOT_TOKEN` and is never logged.
- v1 does not implement session RESUME; a dropped gateway connection is re-established by the supervisor that owns the process.
