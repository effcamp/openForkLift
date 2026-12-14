#!/usr/bin/env node
/* ForkLift MCP server — stdio transport. The LLM client (Claude Desktop, Cursor, …) spawns
   this process locally, talks JSON-RPC over stdin/stdout, tears it down when the session ends.
   No extra container. Everything goes through your ForkLift server, with FORKLIFT_URL and a scoped
   token in FORKLIFT_TOKEN (Settings → API tokens), which also decides which tools are listed: the
   server keeps the profile as records in its database, so there is no data folder to read, and
   this process can run on another machine.

   The same tools over HTTPS, for clients that cannot spawn a process: http.js. */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { buildServer } from './server.js'
import { withProfile } from './state.js'
import { apiConfig, isScoped } from './api-client.js'
import { createRemoteProfile } from './remote.js'

const env = process.env
if (env.OPENGYM_DATA) console.error('[forklift-mcp] OPENGYM_DATA is no longer read: the profile comes from your ForkLift server (FORKLIFT_URL, FORKLIFT_TOKEN)')

let remote = null, scopes = null
try {
  remote = createRemoteProfile(apiConfig(env))
  const me = await remote.me()
  scopes = isScoped(env.FORKLIFT_TOKEN || env.OPENGYM_TOKEN) ? me.scopes : null
  console.error(`[forklift-mcp] serving profile ${me.user.name} (${me.user.id}) through ${apiConfig(env).base}`)
} catch (e) {
  // Every tool stays listed, so the user sees the reason on the first call after fixing it.
  console.error(`[forklift-mcp] ${e.message}`)
}
const server = buildServer({
  scopes,
  around: async fn => {
    if (!remote) remote = createRemoteProfile(apiConfig(env))
    await remote.refresh()
    return withProfile(remote.snapshot(), fn)
  },
})

const transport = new StdioServerTransport()
await server.connect(transport)
// Process stays alive serving JSON-RPC over stdio until the LLM client disconnects.
