#!/usr/bin/env node
/* openGym MCP server — stdio transport. The LLM client (Claude Desktop, Cursor, …) spawns
   this process locally, talks JSON-RPC over stdin/stdout, tears it down when the session ends.
   No extra container. Everything goes through your openGym server, with OPENGYM_URL and a scoped
   token in OPENGYM_TOKEN (Settings → API tokens), which also decides which tools are listed: the
   server keeps the profile as records in its database, so there is no data folder to read, and
   this process can run on another machine.

   The same tools over HTTPS, for clients that cannot spawn a process: http.js. */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { buildServer } from './server.js'
import { withProfile } from './state.js'
import { apiConfig, isScoped } from './api-client.js'
import { createRemoteProfile } from './remote.js'

const env = process.env
if (env.OPENGYM_DATA) console.error('[opengym-mcp] OPENGYM_DATA is no longer read: the profile comes from your openGym server (OPENGYM_URL, OPENGYM_TOKEN)')

let remote = null, scopes = null
try {
  remote = createRemoteProfile(apiConfig(env))
  const me = await remote.me()
  scopes = isScoped(env.OPENGYM_TOKEN) ? me.scopes : null
  console.error(`[opengym-mcp] serving profile ${me.user.name} (${me.user.id}) through ${apiConfig(env).base}`)
} catch (e) {
  // Every tool stays listed, so the user sees the reason on the first call after fixing it.
  console.error(`[opengym-mcp] ${e.message}`)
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
