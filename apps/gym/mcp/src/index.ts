#!/usr/bin/env node
/* ForkLift MCP server — stdio transport. The LLM client (Claude Desktop, Cursor, …) spawns
   this process locally, talks JSON-RPC over stdin/stdout, tears it down when the session ends.
   No extra container. Everything goes through your ForkLift server, with FORKLIFT_URL and a scoped
   token in FORKLIFT_TOKEN (Settings → API tokens), which also decides which tools are listed: the
   server keeps the profile as records in its database, so there is no data folder to read, and
   this process can run on another machine.

   The same tools over HTTPS, for clients that cannot spawn a process: http.js. */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { buildServer } from './server.ts'
import { withProfile } from './state.ts'
import { apiConfig, isScoped } from './api-client.ts'
import { createRemoteProfile, type RemoteProfile } from './remote.ts'
import type { Scopes } from './state.ts'

const env = process.env
if (env.OPENGYM_DATA)
  console.error(
    '[forklift-mcp] OPENGYM_DATA is no longer read: the profile comes from your ForkLift server (FORKLIFT_URL, FORKLIFT_TOKEN)'
  )

let remote: RemoteProfile | null = null
let scopes: Scopes | null = null
try {
  remote = createRemoteProfile(apiConfig(env))
  const me = await remote.me()
  scopes = isScoped(apiConfig(env).token) ? me.scopes : null
  console.error(`[forklift-mcp] serving profile ${me.user.name} (${me.user.id}) through ${apiConfig(env).base}`)
} catch (e) {
  // Every tool stays listed, so the user sees the reason on the first call after fixing it.
  console.error(`[forklift-mcp] ${e instanceof Error ? e.message : String(e)}`)
}
const server = buildServer({
  scopes,
  around: async fn => {
    remote ??= createRemoteProfile(apiConfig(env))
    await remote.refresh()
    return withProfile(remote.snapshot(), fn)
  }
})

const transport = new StdioServerTransport()
await server.connect(transport)
// Process stays alive serving JSON-RPC over stdio until the LLM client disconnects.
