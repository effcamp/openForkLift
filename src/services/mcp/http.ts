#!/usr/bin/env node
/* ForkLift MCP over HTTPS (#781, #314): the same tools as the stdio server, as a Streamable HTTP
   endpoint for clients that cannot spawn a local process (hosted assistants, a phone, another
   machine). It runs as the optional `mcp` container (docker-compose.yml, profile `mcp`), and the
   web container proxies /mcp to it, so it lives on the app's own origin behind whatever already
   publishes the app (docs/MCP_REMOTE.md).

   It holds no data and no secret of its own. Every request carries a scoped token
   (`Authorization: Bearer ogt_…`, Settings → API tokens), and every read and write goes through
   the api with that token (remote.ts), which hands it only its categories and refuses the rest
   (src/services/api/tokens.ts). A paired session's token is not taken here: a full sign-in has no business in
   a hosted client's config. Stateless: no MCP session, a fresh server per request, JSON answers.

   Its settings are in config.ts. */
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import crypto from 'node:crypto'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { orExit } from '@forklift/env'
import { readHttpConfig, type HttpConfig } from './config.ts'
import { buildServer, VERSION } from './server.ts'
import { withProfile } from './state.ts'
import { createRemoteProfile, type RemoteProfile } from './remote.ts'
import type { FetchImpl } from './api-client.ts'

export const MAX_BODY = 1024 * 1024
// The scope words of api/grants.ts ALL_SCOPES (the api is not a dependency of this package) but the
// problem reports': they hold screenshots, for a token somebody makes to work on them. Health data and
// cycle tracking are asked for but start off on that page (api/grants.ts START_OFF).
// The assistant asks for all of it, and the owner picks on the consent page, which starts read only.
export const DEFAULT_SCOPE = [
  'workouts:view workouts:apply plans:view plans:apply bodyweight:view bodyweight:apply',
  'measurements:view measurements:apply notes:view nutrition:view nutrition:apply health:view cycle:view offline_access'
].join(' ')
// A scoped token from Settings (`ogt_`), or a connected assistant's access token (`oat_`).
const TOKEN_RE = /^(ogt_[A-Za-z0-9_-]{43}|oat_[A-Za-z0-9_-]{16,128})$/

// What a thrown value says about itself, whatever it is.
const fieldOf = (e: unknown, name: 'code' | 'status' | 'message'): unknown =>
  e && typeof e === 'object' && name in e ? (e as Record<typeof name, unknown>)[name] : undefined

export interface McpHandlerOptions {
  apiUrl?: string
  path?: string
  allowedOrigins?: string[]
  fetchImpl?: FetchImpl | undefined
  now?: () => number
  publicOrigin?: string
  basePath?: string
}

/** A tiny fixed-window counter: take(key) → seconds to wait, 0 within budget. */
function windowCounter(max: number, ms: number, now: () => number = Date.now) {
  const m = new Map<string, { start: number; n: number }>()
  return {
    take(key: string): number {
      let e = m.get(key)
      if (!e || now() - e.start >= ms) {
        e = { start: now(), n: 0 }
        if (m.size > 10000) m.clear()
      }
      e.n++
      m.set(key, e)
      return e.n > max ? Math.max(1, Math.ceil((e.start + ms - now()) / 1000)) : 0
    }
  }
}

/** The request handler, separate from listening so tests can mount it. */
export function createMcpHandler({
  apiUrl = 'http://api:3000',
  path = '/mcp',
  allowedOrigins = [],
  fetchImpl,
  now = Date.now,
  // The address Claude reaches this endpoint at (MCP_PUBLIC_URL, else ORIGIN), for the OAuth
  // discovery pointer on a 401 (api/grants.ts): Claude and ChatGPT start their sign-in from it. Without one the 401 says only how to make a token.
  publicOrigin = '',
  // Under a subpath deployment the documents live below the prefix too (BASE_PATH, docs/MCP_REMOTE.md).
  basePath = ''
}: McpHandlerOptions = {}) {
  const base = apiUrl.replace(/\/+$/, '')
  // One cached profile per token (by its hash), so a conversation of tool calls reads the
  // document once and then only the revision. Dropped after ten idle minutes.
  const cache = new Map<string, { remote: RemoteProfile; at: number }>()
  const IDLE = 10 * 60000
  const refused = windowCounter(30, 60000, now) // failed sign-ins per client address
  const clientOf = (req: IncomingMessage) =>
    (
      String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')
        .split(',')
        .pop() ?? ''
    ).trim()

  const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers })
    res.end(JSON.stringify(body))
  }
  const rpcError = (res: ServerResponse, status: number, message: unknown, headers?: Record<string, string>) =>
    send(res, status, { jsonrpc: '2.0', error: { code: -32000, message }, id: null }, headers)
  // The pointer Claude and ChatGPT start their sign-in from (RFC 9728 5.1), and the scope they
  // should ask for when the person picks nothing else: read the training, plan it. Claude
  // requires the 401 (it ignores the header on any other status).
  const unauthorized = (res: ServerResponse, why: string) =>
    rpcError(res, 401, why, {
      'WWW-Authenticate':
        'Bearer realm="ForkLift", error="invalid_token", error_description="sign in with ForkLift, or make a token in Settings, API tokens"' +
        (publicOrigin
          ? `, resource_metadata="${publicOrigin}${basePath}/.well-known/oauth-protected-resource/mcp", scope="${DEFAULT_SCOPE}"`
          : '')
    })

  function profileFor(token: string) {
    const key = crypto.createHash('sha256').update(token).digest('hex')
    for (const [k, v] of cache) if (now() - v.at > IDLE) cache.delete(k)
    let hit = cache.get(key)
    if (!hit) {
      const oldest = cache.keys().next().value
      if (cache.size > 500 && oldest !== undefined) cache.delete(oldest)
      hit = { remote: createRemoteProfile({ base, token }, fetchImpl ? { fetchImpl } : {}), at: now() }
      cache.set(key, hit)
    }
    hit.at = now()
    return { key, remote: hit.remote }
  }

  function readJson(req: IncomingMessage) {
    return new Promise<unknown>((resolve, reject) => {
      let size = 0,
        over = false
      const chunks: Buffer[] = []
      req.on('data', (d: Buffer) => {
        size += d.length
        // Drain instead of destroying: a reset socket would drop the 413 (same as api readBody).
        if (over) {
          if (size > 2 * MAX_BODY) req.destroy()
          return
        }
        if (size > MAX_BODY) {
          over = true
          chunks.length = 0
          reject(Object.assign(new Error('body too large'), { status: 413 }))
          return
        }
        chunks.push(d)
      })
      req.on('end', () => {
        if (over) return
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          reject(Object.assign(new Error('invalid json'), { status: 400 }))
        }
      })
      req.on('error', reject)
    })
  }

  // A request without a token this server takes: 401, or 429 once a client keeps sending them.
  function turnAway(res: ServerResponse, who: string, why: string) {
    const wait = refused.take(who)
    if (wait) return rpcError(res, 429, 'too many refused requests, try again later', { 'Retry-After': String(wait) })
    return unauthorized(res, why)
  }
  // ForkLift's refusal of the token, its rate limit, or no answer at all.
  function meFailed(res: ServerResponse, who: string, e: unknown) {
    if (fieldOf(e, 'code') === 'EAUTH')
      return turnAway(
        res,
        who,
        'ForkLift did not accept this token: revoked, expired, or the profile signed out everywhere'
      )
    if (fieldOf(e, 'code') === 'ERATE') return rpcError(res, 429, fieldOf(e, 'message'), { 'Retry-After': '60' })
    return rpcError(res, 502, 'ForkLift could not be reached from the MCP server')
  }

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '', 'http://x')
    const p = url.pathname.replace(/\/+$/, '') || '/'
    if (p === path + '/health' || p === '/health') return send(res, 200, { ok: true, version: VERSION })
    if (p !== path) return send(res, 404, { error: 'not found' })
    // DNS rebinding (the MCP spec's own rule): a browser page on another origin is turned away.
    // Clients that are not browsers send no Origin.
    const origin = req.headers.origin
    if (origin && !allowedOrigins.includes(origin.replace(/\/+$/, ''))) return rpcError(res, 403, 'origin not allowed')
    if (req.method !== 'POST')
      return rpcError(res, 405, 'POST only: this endpoint is stateless (no GET stream, no session to delete)', {
        Allow: 'POST'
      })

    const auth = req.headers.authorization || ''
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
    const who = clientOf(req)
    if (!TOKEN_RE.test(token))
      return turnAway(
        res,
        who,
        token
          ? 'that is not a ForkLift API token (ogt_…) or connector token; a paired session is not taken here'
          : 'a ForkLift API token is needed (Authorization: Bearer ogt_…)'
      )

    let body: unknown
    try {
      body = await readJson(req)
    } catch (e) {
      return rpcError(res, Number(fieldOf(e, 'status')) || 400, fieldOf(e, 'message'))
    }

    const { key, remote } = profileFor(token)
    let me
    try {
      me = await remote.me({ fresh: true })
    } catch (e) {
      cache.delete(key)
      return meFailed(res, who, e)
    }

    const server = buildServer({
      scopes: me.scopes ?? {},
      around: async fn => {
        await remote.refresh()
        return withProfile(remote.snapshot(), fn)
      }
    })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => {
      transport.close().catch(() => {})
      server.close().catch(() => {})
    })
    try {
      await server.connect(transport)
      await transport.handleRequest(req, res, body)
    } catch (e) {
      console.error('[forklift-mcp] request failed:', fieldOf(e, 'message') || e)
      if (!res.headersSent) rpcError(res, 500, 'internal error')
    }
  }
}

// The port a listening server is on (a string only for a pipe, which this never listens on).
const addressPort = (a: ReturnType<http.Server['address']>) => (a && typeof a === 'object' ? a.port : a)

/** Listens with the container's settings (serve-http.ts, the container's command). */
export function listen(config: HttpConfig): http.Server {
  const handle = createMcpHandler({
    apiUrl: config.FORKLIFT_API_URL,
    path: config.MCP_PATH,
    allowedOrigins: config.MCP_ALLOWED_ORIGINS ?? (config.ORIGIN ? [config.ORIGIN] : []),
    publicOrigin: config.MCP_PUBLIC_URL ?? config.ORIGIN ?? '',
    basePath: config.BASE_PATH
  })
  const srv = http.createServer((req, res) => {
    handle(req, res).catch(e => {
      console.error(e)
      if (!res.headersSent) {
        res.writeHead(500)
        res.end()
      }
    })
  })
  srv.requestTimeout = 120000
  srv.headersTimeout = 30000
  srv.listen(config.MCP_PORT, () =>
    console.error(
      `[forklift-mcp] http on :${addressPort(srv.address())}${config.MCP_PATH} -> ${config.FORKLIFT_API_URL}`
    )
  )
  return srv
}

// Started as a program without serve-http.ts: on the built-in exercise catalogue.
if (import.meta.url === `file://${process.argv[1]}`) listen(orExit(() => readHttpConfig()))
