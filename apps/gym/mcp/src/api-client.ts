/* The one way the MCP server reads and writes: through the ForkLift api, with a scoped token
   (ogt_…, Settings → API tokens). The api keeps the profile as records in Postgres; its token
   procedures (tRPC `tokenData.*`, api/trpc/router.ts) hand the token only its categories and write
   a change as records, over the exact revision it read. Their types come from the api's router, so
   a change there that this side doesn't follow fails `tsc` here. A server from before tRPC (it
   answers /api/trpc with its plain 404) is read over the REST routes it has (/api/token/*).

   The token only ever travels over https (plain http to this machine aside), and it is never put
   into a result or an error message. */

import { currentProfile } from './state.ts'
import type { AppRouterInputs, AppRouterOutputs } from '../../api/trpc/router.ts'

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
// What a session token is made of (api/server.ts makeSession: `uid:exp:ver` and a base64url MAC).
// Checked before it goes into a header, because the header check's own error quotes the value.
const TOKEN_CHARS = /^[A-Za-z0-9._:~+/=-]+$/
const TIMEOUT_MS = 15000

/** The server's address and the token a request carries. */
export interface ApiConfig {
  base: string
  token: string
}
/** An answer the caller acts on: 2xx, or 409 with the profile as it is now. */
export interface ApiAnswer {
  status: number
  body: ApiBody | null
}
/** What the token's calls answer (api/trpc/router.ts `tokenData`), and a write's 409: the
 *  profile as the server has it now, to merge into and write again. */
type TokenOutputs = AppRouterOutputs['tokenData']
export interface Conflict {
  error: string
  rev: number
  state: Record<string, unknown>
}
export interface TokenCalls {
  me: { input: undefined; output: TokenOutputs['me'] }
  data: { input: undefined; output: TokenOutputs['get'] }
  rev: { input: undefined; output: TokenOutputs['rev'] }
  put: { input: AppRouterInputs['tokenData']['put']; output: TokenOutputs['put'] }
}
export type TokenCall = keyof TokenCalls
/** A call's answer: its output, or (a write only) the 409 with the profile as it is now. The body
 *  is the server's JSON, so the callers still check the fields they lean on. */
export type CallAnswer<K extends TokenCall> =
  | { status: 200; body: Partial<TokenCalls[K]['output']> | null }
  | { status: 409; body: Partial<Conflict> | null }
/** The fields of an answer the MCP server reads; the rest is passed on as it came. */
export interface ApiBody {
  user?: { id?: unknown; name?: unknown }
  token?: { scopes?: Partial<Record<string, string>> }
  state?: unknown
  rev?: unknown
  code?: unknown
  error?: unknown
  [field: string]: unknown
}
export type FetchImpl = typeof fetch
/** An error the tools answer with: `code` says what kind (ENOCONFIG, EAUTH, EAPI, ...). */
export class McpError extends Error {
  code: string
  status?: number
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}
function fail(code: string, message: string, extra?: { status: number }): McpError {
  const err = new McpError(code, message)
  if (extra) Object.assign(err, extra)
  return err
}

/** The server's base URL, checked: https, or http to this machine. Throws ENOCONFIG. */
export function apiBase(raw: unknown): string {
  let u
  try {
    // oxlint-disable-next-line typescript/no-base-to-string -- a config value, read as its text
    u = new URL(String(raw || '').trim())
  } catch {
    throw fail('ENOCONFIG', 'FORKLIFT_URL is not a URL: the address you open ForkLift at, e.g. https://gym.example.com')
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.has(u.hostname))) {
    throw fail(
      'ENOCONFIG',
      'FORKLIFT_URL must be https:// (plain http only for localhost): the token it carries is a full sign-in to your profile'
    )
  }
  // A subpath install (/gym) keeps its path; the routes hang off it.
  return u.origin + u.pathname.replace(/\/+$/, '')
}

/** Whether a token is a scoped one (Settings → API tokens, api/tokens.ts). */
export const isScoped = (token: unknown): token is string => typeof token === 'string' && token.startsWith('ogt_')

/** Each call: its tRPC procedure, and the REST route a server from before tRPC has for it. */
const CALLS: Record<TokenCall, { procedure: string; mutation: boolean; rest: [method: string, path: string] }> = {
  me: { procedure: 'tokenData.me', mutation: false, rest: ['GET', '/api/token/me'] },
  data: { procedure: 'tokenData.get', mutation: false, rest: ['GET', '/api/token/data'] },
  rev: { procedure: 'tokenData.rev', mutation: false, rest: ['GET', '/api/token/data/rev'] },
  put: { procedure: 'tokenData.put', mutation: true, rest: ['PUT', '/api/token/data'] }
}
/** The servers (by base URL) found to have no tRPC, and when: asked over REST for a while, then
 *  over tRPC again, so an MCP server that started before its api was upgraded moves over. */
const restOnly = new Map<string, number>()
const REST_RECHECK_MS = 10 * 60000
const usesRest = (base: string) => {
  const at = restOnly.get(base)
  if (at === undefined) return false
  if (Date.now() - at < REST_RECHECK_MS) return true
  restOnly.delete(base)
  return false
}
/** What a call is named as in an error message: the procedure, or the REST route it went to. */
export const callName = (cfg: ApiConfig, call: TokenCall) =>
  restOnly.has(cfg.base) ? CALLS[call].rest.join(' ') : CALLS[call].procedure

/**
 * One of the token's calls (`tokenData.*`): the answer, or a 409 with the profile as it is now
 * (a write's conflict is the caller's to merge); throws EAUTH, ESCOPE, ERATE, ETOOBIG, EAPI
 * otherwise. `fetchImpl` is for tests.
 */
export async function apiCall<K extends TokenCall>(
  cfg: ApiConfig,
  call: K,
  {
    input,
    timeoutMs = TIMEOUT_MS,
    fetchImpl = fetch
  }: { input?: TokenCalls[K]['input']; timeoutMs?: number; fetchImpl?: FetchImpl | undefined } = {}
): Promise<CallAnswer<K>> {
  const c = CALLS[call]
  const opts = { timeoutMs, fetchImpl }
  if (!usesRest(cfg.base)) {
    const r = await request(
      cfg,
      '/api/trpc/' + c.procedure,
      c.mutation ? { ...opts, method: 'POST', body: input ?? {} } : opts
    )
    const envelope = r.data as TrpcEnvelope | null
    const trpc = isTrpcError(envelope) || (!!envelope && typeof envelope.result === 'object')
    // Not a tRPC answer: a server from before tRPC (its plain 404), or something in front of it
    // that serves its own page there. Its REST routes answer the same calls. An answer that is
    // neither on a tRPC route (a proxy's 502 page) is still answered by its status below.
    if (!trpc && (r.status === 404 || (r.status >= 200 && r.status < 300))) {
      restOnly.set(cfg.base, Date.now())
    } else {
      // A tRPC error carries the REST route's message, code and fields (api/trpc/init.ts): put
      // back into the flat shape the statuses below read.
      const body = isTrpcError(envelope)
        ? {
            error: envelope.error.message,
            ...(envelope.error.data?.appCode ? { code: envelope.error.data.appCode } : {}),
            ...envelope.error.data?.extra
          }
        : (envelope?.result?.data ?? null)
      return answer(r.status, body) as CallAnswer<K>
    }
  }
  const [method, path] = c.rest
  const r = await request(cfg, path, input === undefined ? { ...opts, method } : { ...opts, method, body: input })
  return answer(r.status, r.data) as CallAnswer<K>
}

/** What the food procedures take and answer (api/trpc/token-food.ts), by name. */
type FoodInputs = AppRouterInputs['tokenFood']
export type FoodAnswers = AppRouterOutputs['tokenFood']
/** The POSTs: the writes, and `match`, because what somebody ate does not belong in an address. */
const FOOD_POSTS = new Set<keyof FoodAnswers>(['match', 'log', 'update', 'remove'])

/**
 * One of the token's food calls (`tokenFood.*`): its answer. Throws what apiCall does, and EINVAL
 * for an input the server refuses. A server from before these procedures has no other way to ask.
 */
export async function foodCall<K extends keyof FoodAnswers>(
  cfg: ApiConfig,
  name: K,
  input?: FoodInputs[K],
  { timeoutMs = TIMEOUT_MS, fetchImpl = fetch }: { timeoutMs?: number; fetchImpl?: FetchImpl } = {}
): Promise<FoodAnswers[K]> {
  const path = '/api/trpc/tokenFood.' + name
  const opts = { timeoutMs, fetchImpl }
  const r = FOOD_POSTS.has(name)
    ? await request(cfg, path, { ...opts, method: 'POST', body: input ?? {} })
    : await request(
        cfg,
        input === undefined ? path : `${path}?input=${encodeURIComponent(JSON.stringify(input))}`,
        opts
      )
  const envelope = r.data as TrpcEnvelope | null
  if (!isTrpcError(envelope)) {
    if (r.status === 200 && envelope?.result) return envelope.result.data as FoodAnswers[K]
    if (r.status === 404) throw tooOld()
    answer(r.status, r.data)
    throw fail('EAPI', `the ForkLift server's answer to tokenFood.${name} was not one this server understands`)
  }
  const { message, data } = envelope.error
  if (r.status === 404 && !data?.appCode) throw tooOld()
  if (r.status === 403)
    throw fail(
      'ESCOPE',
      data?.appCode === 'scope'
        ? 'this token may not do that with nutrition. Nothing was saved. Settings → API tokens makes a new one: See to read food, Change directly to log it'
        : message,
      { status: 403 }
    )
  // Refused for what was asked: a field, an id nothing has, a unit the food cannot be counted in.
  if (r.status === 400 || r.status === 404 || r.status === 422) {
    const why = data?.issues?.map(i => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw fail('EINVAL', why || message, { status: r.status })
  }
  if (r.status === 409) throw fail('ECONFLICT', message, { status: 409 })
  // The server's limit on matching meals and on this token, with how long to wait.
  if (r.status === 429) {
    const wait = data?.extra?.retryAfter
    throw fail('ERATE', `too many requests; try again ${typeof wait === 'number' ? `in ${wait} s` : 'in a minute'}`, {
      status: 429
    })
  }
  answer(r.status, { error: message, ...(data?.appCode ? { code: data.appCode } : {}) })
  throw fail('EAPI', `the ForkLift server answered ${r.status}: ${message.slice(0, 200)}`, { status: r.status })
}
const tooOld = () =>
  fail('EAPI', 'this ForkLift server is older than the food tools: update it to the version of this MCP server')

interface TrpcEnvelope {
  result?: { data?: unknown }
  error?: {
    message: string
    data?: {
      appCode?: string | null
      extra?: Record<string, unknown> | null
      issues?: { path: string[]; message: string }[] | null
    }
  }
}
const isTrpcError = (e: TrpcEnvelope | null): e is Required<Pick<TrpcEnvelope, 'error'>> =>
  !!e && typeof e.error === 'object' && e.error !== null && typeof e.error.message === 'string'

/** { base, token } from the environment, or ENOCONFIG saying what to set. Inside a request the
 *  HTTP server took (http.ts), the token that request carried, whatever the environment says. */
export function apiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const ctx = currentProfile()
  if (ctx?.api) return ctx.api
  // OPENGYM_*: the 0.1.0 names, still read when the new ones are unset or blank.
  const url = env.FORKLIFT_URL?.trim() || env.OPENGYM_URL?.trim() || ''
  const token = env.FORKLIFT_TOKEN?.trim() || env.OPENGYM_TOKEN?.trim() || ''
  if (!url || !token) {
    throw fail(
      'ENOCONFIG',
      'this MCP server reads and writes through your ForkLift server: set FORKLIFT_URL and FORKLIFT_TOKEN (an API token from Settings → API tokens) in its config (mcp/README.md)'
    )
  }
  if (!TOKEN_CHARS.test(token)) {
    throw fail(
      'ENOCONFIG',
      'FORKLIFT_TOKEN has characters a token never has (a line break or space from copying it?): paste it again as one line'
    )
  }
  const base = apiBase(url)
  if (!isScoped(token)) {
    throw fail(
      'ENOCONFIG',
      'FORKLIFT_TOKEN must be an API token (it starts with ogt_): make one in Settings → API tokens. The ForkLift server no longer serves the whole profile to a signed-in session.'
    )
  }
  return { base, token }
}

/** One request: its status and its JSON (null for anything else). Throws EAPI when the server
 *  can't be reached or redirects. */
async function request(
  cfg: ApiConfig,
  path: string,
  {
    method = 'GET',
    body,
    timeoutMs,
    fetchImpl
  }: { method?: string; body?: unknown; timeoutMs: number; fetchImpl: FetchImpl }
): Promise<{ status: number; data: unknown }> {
  let res
  try {
    res = await fetchImpl(cfg.base + path, {
      method,
      headers: {
        authorization: 'Bearer ' + cfg.token,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
      // Never followed: a redirect to http:// or to another host would replay the profile (or,
      // there, whatever FORKLIFT_URL promised.
      redirect: 'manual'
    })
  } catch (e) {
    // Only a code or a name, never the exception's text: some of them quote what was sent.
    const name = e instanceof Error ? e.name : undefined
    const cause: unknown = e instanceof Error ? e.cause : undefined
    const causeCode =
      cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string' ? cause.code : undefined
    const why =
      name === 'TimeoutError' ? `no answer within ${timeoutMs / 1000} s` : causeCode || name || 'network error'
    throw fail('EAPI', `could not reach the ForkLift server at ${cfg.base} (${why})`)
  }
  if (res.status >= 300 && res.status < 400) {
    throw fail(
      'EAPI',
      `the ForkLift server at ${cfg.base} redirects (${res.status}); set FORKLIFT_URL to the https address ForkLift is actually served at`,
      { status: res.status }
    )
  }
  let data: unknown = null
  try {
    data = await res.json()
  } catch {
    /* an HTML error page from a proxy: the status says enough */
  }
  return { status: res.status, data }
}

/** { status, body } for 2xx and 409 (a conflict is the caller's to merge); throws EAUTH, ESCOPE,
 *  ERATE, ETOOBIG, EAPI otherwise. */
function answer(status: number, raw: unknown): ApiAnswer {
  // The server's JSON, read field by field by the callers.
  const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as ApiBody) : null
  if ((status >= 200 && status < 300) || status === 409) return { status, body: data }
  if (status === 401) {
    throw fail(
      'EAUTH',
      'the ForkLift server did not accept this token: it was revoked, it expired, or the profile signed out everywhere. Make a new one in Settings → API tokens.'
    )
  }
  if (status === 403 && data?.code === 'scope') {
    throw fail(
      'ESCOPE',
      'this token may not make that change: give it "Change directly" for that category in Settings → API tokens (a new token), or make the change in the app. Nothing was saved.',
      { status: 403 }
    )
  }
  if (status === 429)
    throw fail('ERATE', 'the ForkLift server says this token made too many requests; wait a minute and try again', {
      status: 429
    })
  if (status === 413)
    throw fail('ETOOBIG', 'the profile is larger than the server accepts in one write (MAX_BODY); nothing was saved')
  const said = data && typeof data.error === 'string' ? `: ${data.error.slice(0, 200)}` : ''
  throw fail('EAPI', `the ForkLift server answered ${status}${said}`, { status })
}
