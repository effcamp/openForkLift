/* Scoped tokens and the assistants' connector sign-in, kept by Better Auth (issue #240 steps 3-4).
 *
 *   key        an `ogt_` token a person makes in Settings → API tokens for one program, with the
 *              categories it may see and change (tokens.ts says what each reaches). Better Auth's
 *              api-key plugin makes it, stores its SHA-256 and checks it.
 *   connection Claude (or another assistant) signed in with OAuth 2.1 (docs/MCP_REMOTE.md): its
 *              metadata document names it (CIMD), the owner says yes on the app's consent page
 *              (views/Connect.tsx), and it gets an `oat_` access token for an hour and an `ort_`
 *              refresh token that rotates on every use. Better Auth's oauth-provider plugin runs
 *              the protocol; the scopes are the same categories as a key's ("workouts:view").
 *
 * What stays ours: the routes (server.ts, at the same /api/oauth/* addresses as before), the
 * consent page, which assistants may sign in (OAUTH_CLIENT_HOSTS), the per-token budget, the
 * audit and sharing logs, and what a token may read and write (tokens.ts scopedState, mergeScoped).
 * Settings lists keys and connections together and ends either. */
import crypto from 'node:crypto'
import type { Where } from 'better-auth'
import { ACCESS_PREFIX, KEY_PREFIX, REFRESH_PREFIX, grantHash } from './auth.ts'
import type { Auth } from './auth.ts'
import { ScopeError, TOKENS_MAX, DEFAULT_DAYS, cleanTokenScopes, grantsNothing } from './tokens.ts'
import type { Scopes } from './tokens.ts'
import { START_OFF, TOKEN_CATEGORIES, TOKEN_DAYS, TOKEN_LEVELS, type TokenLevel } from '@forklift/contract/tokens'

/** A key or a connection, as server.ts uses it: never the token, never its hash. */
export interface Grant {
  id: string
  userId: string
  kind: 'key' | 'connector'
  name: string
  /** The first characters after the prefix, so a list can tell two keys apart. */
  hint: string
  scopes: Scopes
  created: number
  exp: number | null
  used: number | null
  /** For a connection: which assistant, and its OAuth client. */
  connector?: { assistant: string; client: string; name: string }
}
/** A grant as Settings lists it. */
export interface GrantListing {
  id: string
  name: string
  hint: string
  scopes: Scopes
  created: number
  exp: number | null
  used: number | null
  connector?: { assistant: string; client: string }
}

const isLevel = (v: unknown): v is TokenLevel => (TOKEN_LEVELS as readonly unknown[]).includes(v)
const rank = (lv: TokenLevel) => TOKEN_LEVELS.indexOf(lv)
const time = (v: unknown) => (v ? new Date(v as string).getTime() : null)

/** Scope words, one per category and level: "workouts:view", "plans:apply". */
export const SCOPES = TOKEN_CATEGORIES.flatMap(c =>
  c.max === 'apply' ? [`${c.id}:view`, `${c.id}:apply`] : [`${c.id}:view`]
)
/** Every word a client may ask for: the categories, and a refresh token. */
export const ALL_SCOPES = [...SCOPES, 'offline_access']
/** A scope string as a scope map (unknown words ignored, the highest level per category). */
export function scopesFrom(words: string | readonly string[] | null | undefined): Scopes {
  const out: Record<string, TokenLevel> = {}
  const list = typeof words === 'string' ? words.split(/\s+/) : (words ?? [])
  for (const w of list) {
    const [cat = '', lv] = w.split(':')
    if (!TOKEN_CATEGORIES.some(c => c.id === cat) || !isLevel(lv)) continue
    if (rank(lv) > rank(out[cat] ?? 'off')) out[cat] = lv
  }
  return cleanTokenScopes(out)
}
/** A scope map as scope words: the level picked for each category, nothing for `off`. */
export const scopeWords = (scopes: Partial<Record<string, string>> | null | undefined): string[] =>
  Object.entries(scopes ?? {})
    .filter(([, v]) => v && v !== 'off')
    .map(([k, v]) => `${k}:${v}`)

/** A key's permissions, as Better Auth keeps them: { workouts: ['view'] }. */
const toPermissions = (s: Scopes) =>
  Object.fromEntries(Object.entries(s).flatMap(([k, v]) => (v === 'off' ? [] : [[k, [v]]])))
const fromPermissions = (p: unknown): Scopes =>
  cleanTokenScopes(
    p && typeof p === 'object'
      ? Object.fromEntries(
          Object.entries(p as Record<string, unknown>).map(([k, v]) => [
            k,
            Array.isArray(v) ? (v.includes('apply') ? 'apply' : v.includes('view') ? 'view' : 'off') : 'off'
          ])
        )
      : {}
  )

const nameOf = (v: unknown) =>
  (typeof v === 'string' ? v : '')
    // oxlint-disable-next-line no-control-regex -- control and direction characters are what it takes out
    .replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '')
    .trim()
    .slice(0, 40) || 'API token'

/* ---------- which assistant ---------- */

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]', '::1']
/** Which assistant a client is, from its metadata document address or where it sends people back:
 *  Settings says "Connected via Claude". */
export function assistantOf(address: string, name = ''): string {
  let host = ''
  try {
    host = new URL(address).hostname.toLowerCase()
  } catch {
    /* none */
  }
  const under = (d: string) => host === d || host.endsWith('.' + d)
  if (under('claude.ai') || under('claude.com') || under('anthropic.com')) return 'claude'
  if (under('chatgpt.com') || under('openai.com')) return 'chatgpt'
  if (under('gemini.google.com') || under('google.com') || under('googleusercontent.com')) return 'gemini'
  // A loopback client says who it is only by name: Claude Code, Codex, Gemini CLI.
  if (LOOPBACK.includes(host)) {
    if (/claude/i.test(name)) return 'claude'
    if (/chatgpt|codex|openai/i.test(name)) return 'chatgpt'
    if (/gemini/i.test(name)) return 'gemini'
  }
  return 'other'
}

/** Whether a client metadata document's address is on one of `hosts` (or under it): the
 *  assistants allowed to sign in. Only https, no port, no credentials. */
export function clientHostAllowed(hosts: readonly string[], url: string): boolean {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return false
  const host = u.hostname.toLowerCase()
  return hosts.some(h => host === h || host.endsWith('.' + h))
}

/* ---------- the grants ---------- */

type Row = Record<string, unknown>
export type AuthorizeResult =
  { kind: 'consent'; query: string } | { kind: 'redirect'; url: string } | { kind: 'error'; message: string }
/** What the consent page shows for a waiting sign-in. */
export interface ConsentRequest {
  client: string
  assistant: string
  redirectHost: string
  loopback: boolean
  /** What the page starts on: every category asked for, read only, but health data off (START_OFF). */
  scopes: Scopes
  /** The most the owner can allow per category: what the assistant asked for. */
  limits: Scopes
}

const keyGrant = (r: Row): Grant => ({
  id: String(r.id),
  userId: String(r.referenceId ?? r.userId),
  kind: 'key',
  name: typeof r.name === 'string' ? r.name : '',
  hint: typeof r.start === 'string' ? r.start.slice(KEY_PREFIX.length) : '',
  scopes: fromPermissions(typeof r.permissions === 'string' ? JSON.parse(r.permissions) : r.permissions),
  created: time(r.createdAt) ?? 0,
  exp: time(r.expiresAt),
  used: time(r.lastRequest)
})

const clientName = (c: Row | null, clientId: string) => {
  if (c && typeof c.name === 'string' && c.name.trim()) return nameOf(c.name).slice(0, 60)
  try {
    return new URL(clientId).hostname
  } catch {
    return 'MCP client'
  }
}
const assistantFor = (c: Row | null, clientId: string) => {
  const name = c && typeof c.name === 'string' ? c.name : ''
  const redirects = c && Array.isArray(c.redirectUris) ? (c.redirectUris as string[]) : []
  const by = assistantOf(clientId, name)
  return by !== 'other' ? by : assistantOf(redirects[0] ?? '', name)
}

type AuthRequest = { method: string; headers?: Headers | Record<string, string>; body?: string }
const bearer = (token: string | null) => new Headers(token ? { authorization: `Bearer ${token}` } : {})

/** `want`, but in no category more than `limits` allows. */
const atMost = (want: Scopes, limits: Scopes): Scopes =>
  cleanTokenScopes(
    Object.fromEntries(
      TOKEN_CATEGORIES.map(c => [c.id, rank(want[c.id]) <= rank(limits[c.id]) ? want[c.id] : limits[c.id]])
    )
  )

/** A query as Better Auth takes it: a repeated key as a list. */
function queryObject(query: URLSearchParams): Record<string, string | string[]> {
  const q: Record<string, string | string[]> = {}
  for (const k of new Set(query.keys())) {
    const all = query.getAll(k)
    q[k] = all.length > 1 ? all : (all[0] ?? '')
  }
  return q
}

/** Where Better Auth sent the authorize request: the consent page, an error, or the assistant. */
function authorizeAnswer(url: string): AuthorizeResult {
  if (!url) return { kind: 'error', message: 'the sign-in could not start' }
  const at = new URL(url, 'http://x')
  if (at.pathname === '/oauth/login' || at.pathname === '/oauth/consent')
    return { kind: 'consent', query: at.search.slice(1) }
  // Better Auth's own error page stands for an error it could not send back to the client.
  if (at.searchParams.get('error') && !/^https?:\/\/(?!x\/)/.test(url))
    return {
      kind: 'error',
      message: at.searchParams.get('error_description') || at.searchParams.get('error') || ''
    }
  return { kind: 'redirect', url }
}

/** The host a sign-in returns to, and whether it is this machine. */
function redirectOf(redirect: string): { redirectHost: string; loopback: boolean } {
  try {
    const u = new URL(redirect)
    return { redirectHost: u.host, loopback: LOOPBACK.includes(u.hostname) }
  } catch {
    /* checked by Better Auth at authorize */
    return { redirectHost: '', loopback: false }
  }
}

/** The rows behind the grants: the keys, the connections and their clients. */
function grantRows(ready: Auth['auth']['$context']) {
  async function clientOf(clientId: string) {
    const ctx = await ready
    return ctx.adapter.findOne<Row>({ model: 'oauthClient', where: [{ field: 'clientId', value: clientId }] })
  }
  /** A connection: the consent row, its client, and when its tokens were last renewed. */
  async function connectionGrant(consent: Row): Promise<Grant> {
    const ctx = await ready
    const clientId = String(consent.clientId)
    const client = await clientOf(clientId)
    const latest = await ctx.adapter.findMany<Row>({
      model: 'oauthAccessToken',
      where: [
        { field: 'clientId', value: clientId },
        { field: 'userId', value: String(consent.userId) }
      ],
      sortBy: { field: 'createdAt', direction: 'desc' },
      limit: 1
    })
    const name = clientName(client, clientId)
    return {
      id: String(consent.id),
      userId: String(consent.userId),
      kind: 'connector',
      name: `${name} (connector)`,
      hint: '',
      scopes: scopesFrom(consent.scopes as string[]),
      created: time(consent.createdAt) ?? 0,
      exp: null,
      used: time(latest[0]?.createdAt),
      connector: { assistant: assistantFor(client, clientId), client: clientId, name }
    }
  }

  /** Every token and refresh token of one assistant for one owner, and what they allowed it. */
  async function endConnection(clientId: string, userId: string) {
    const ctx = await ready
    const where: Where[] = [
      { field: 'clientId', value: clientId },
      { field: 'userId', value: userId }
    ]
    // Access tokens point at their refresh token: they go first.
    await ctx.adapter.deleteMany({ model: 'oauthAccessToken', where })
    await ctx.adapter.deleteMany({ model: 'oauthRefreshToken', where })
    await ctx.adapter.deleteMany({ model: 'oauthConsent', where })
  }

  async function keysOf(userId: string) {
    const ctx = await ready
    const now = Date.now()
    return (
      await ctx.adapter.findMany<Row>({
        model: 'apikey',
        where: [{ field: 'referenceId', value: userId }],
        sortBy: { field: 'createdAt', direction: 'asc' }
      })
    )
      .map(keyGrant)
      .filter(g => !g.exp || g.exp > now)
  }
  async function connectionsOf(userId: string) {
    const ctx = await ready
    const rows = await ctx.adapter.findMany<Row>({
      model: 'oauthConsent',
      where: [{ field: 'userId', value: userId }],
      sortBy: { field: 'createdAt', direction: 'asc' }
    })
    return Promise.all(rows.map(connectionGrant))
  }

  return { clientOf, connectionGrant, endConnection, keysOf, connectionsOf }
}

/** What the consent page starts on: read only, health data off. The owner raises what they want. */
const startingScopes = (limits: Scopes): Scopes =>
  cleanTokenScopes(
    Object.fromEntries(
      TOKEN_CATEGORIES.map(c => [c.id, limits[c.id] === 'off' || START_OFF.has(c.id) ? 'off' : 'view'])
    )
  )

/** Better Auth keeps with each assistant the scopes the server had when it registered, and refuses to be asked
    for any other. So when the server gains a scope, an assistant from before may ask for it too. It gets
    nothing by that: what it may do is in its consent, which the owner gives. */
export async function letClientsAsk({ auth }: Auth, scopes: readonly string[]): Promise<void> {
  const ctx = await auth.$context
  for (const c of await ctx.adapter.findMany<Row>({ model: 'oauthClient', limit: 1000 })) {
    const has = Array.isArray(c.scopes) ? (c.scopes as string[]) : null
    if (!has || scopes.every(s => has.includes(s))) continue
    await ctx.adapter.update({
      model: 'oauthClient',
      where: [{ field: 'clientId', value: String(c.clientId) }],
      update: { scopes: [...new Set([...has, ...scopes])] }
    })
  }
}

export function createGrants(AUTH: Auth, { issuer }: { issuer: string }) {
  const { auth } = AUTH
  const ready = auth.$context

  const { clientOf, connectionGrant, endConnection, keysOf, connectionsOf } = grantRows(ready)

  /** The Better Auth endpoint for a request, answered as a Response (the token endpoint). */
  const call = (path: string, req: AuthRequest) =>
    auth.handler(new Request(new URL(path, issuer.replace(/\/*$/, '/')), req))

  return {
    /** A new key for `userId`. Past TOKENS_MAX the owner is told no rather than losing one. */
    async createKey(userId: string, input: { name?: unknown; scopes?: unknown; days?: unknown }) {
      const scopes = cleanTokenScopes(input.scopes)
      if (grantsNothing(scopes))
        throw new ScopeError(400, 'nothing-granted', 'a token needs at least one thing it may see')
      const d = input.days == null ? DEFAULT_DAYS : Number(input.days)
      if (!TOKEN_DAYS.includes(d)) throw new ScopeError(400, 'bad-days', 'days must be one of ' + TOKEN_DAYS.join(', '))
      if ((await keysOf(userId)).length >= TOKENS_MAX)
        throw new ScopeError(409, 'too-many', `at most ${TOKENS_MAX} tokens per profile: revoke one first`)
      const made = await auth.api.createApiKey({
        body: {
          userId,
          name: nameOf(input.name),
          permissions: toPermissions(scopes),
          ...(d ? { expiresIn: d * 86400 } : {})
        }
      })
      return { token: made.key, grant: keyGrant(made) }
    },

    /** The key a presented value stands for, or null: unknown, expired or revoked. */
    async findKey(token: string): Promise<Grant | null> {
      if (!token.startsWith(KEY_PREFIX) || token.length !== KEY_PREFIX.length + 43) return null
      const r = await auth.api.verifyApiKey({ body: { key: token } })
      if (!r.valid || !r.key) return null
      return keyGrant(r.key)
    },

    /** The connection an access token belongs to, or null: unknown, expired or ended. */
    async findAccess(token: string): Promise<Grant | null> {
      if (!token.startsWith(ACCESS_PREFIX) || token.length > 200) return null
      const ctx = await ready
      const row = await ctx.adapter.findOne<Row>({
        model: 'oauthAccessToken',
        where: [{ field: 'token', value: grantHash(token.slice(ACCESS_PREFIX.length), 'access_token') }]
      })
      const exp = time(row?.expiresAt)
      if (!row || row.revoked || !exp || exp <= Date.now() || typeof row.userId !== 'string') return null
      // A refresh hands out a new pair: the access token of the refresh token it replaced ends too.
      if (typeof row.refreshId === 'string') {
        const parent = await ctx.adapter.findOne<Row>({
          model: 'oauthRefreshToken',
          where: [{ field: 'id', value: row.refreshId }]
        })
        if (!parent || parent.revoked) return null
      }
      const consent = await ctx.adapter.findOne<Row>({
        model: 'oauthConsent',
        where: [
          { field: 'clientId', value: String(row.clientId) },
          { field: 'userId', value: row.userId }
        ]
      })
      if (!consent) return null
      // What this token was given, never more than the consent holds now.
      const g = await connectionGrant(consent)
      g.scopes = atMost(scopesFrom(row.scopes as string[]), g.scopes)
      return grantsNothing(g.scopes) ? null : g
    },

    /** Settings → API tokens: keys and connections, without a secret. */
    async list(userId: string): Promise<GrantListing[]> {
      const all = [...(await keysOf(userId)), ...(await connectionsOf(userId))]
      return all.map(g => ({
        id: g.id,
        name: g.name,
        hint: g.hint,
        scopes: { ...g.scopes },
        created: g.created,
        exp: g.exp,
        used: g.used,
        ...(g.connector ? { connector: { assistant: g.connector.assistant, client: g.connector.name } } : {})
      }))
    },

    /** One key or connection gone (`id`), or every one of `userId`'s. Returns what went. */
    async revoke(userId: string, id: string | null = null): Promise<Grant[]> {
      const ctx = await ready
      const keys = (await keysOf(userId)).filter(g => id == null || g.id === id)
      const conns = (await connectionsOf(userId)).filter(g => id == null || g.id === id)
      for (const k of keys) await ctx.adapter.delete({ model: 'apikey', where: [{ field: 'id', value: k.id }] })
      for (const c of conns) if (c.connector) await endConnection(c.connector.client, userId)
      // Expired keys are not listed, so they go here too when everything does.
      if (id == null)
        await ctx.adapter.deleteMany({ model: 'apikey', where: [{ field: 'referenceId', value: userId }] })
      return [...keys, ...conns]
    },

    /* ---------- the sign-in ---------- */

    /** GET /api/oauth/authorize, with the session of the browser asking (or none). Either the
        consent page is needed (its signed request is returned), or Better Auth already answers:
        the code (an assistant the owner allowed before), or an error for the assistant. */
    async authorize(query: URLSearchParams, sessionToken: string | null): Promise<AuthorizeResult> {
      const q = queryObject(query)
      let url: string
      try {
        const headers = bearer(sessionToken)
        headers.set('accept', 'application/json')
        const r = (await auth.api.oauth2Authorize({ method: 'GET', query: q, body: {}, headers } as never)) as unknown
        url = typeof r === 'object' && r && 'url' in r ? String(r.url) : ''
      } catch (e) {
        if (!isApiError(e)) throw e
        if (e.statusCode === 302) url = e.headers?.get?.('location') ?? ''
        else return { kind: 'error', message: errorText(e) }
      }
      return authorizeAnswer(url)
    },

    /** What the consent page shows for a signed request. */
    async describe(signed: string): Promise<ConsentRequest | null> {
      const q = new URLSearchParams(signed)
      const exp = Number(q.get('exp'))
      if (!exp || exp * 1000 < Date.now()) return null
      const clientId = q.get('client_id') || ''
      const client = await clientOf(clientId)
      if (!client) return null
      const { redirectHost, loopback } = redirectOf(q.get('redirect_uri') || '')
      const limits = scopesFrom(q.get('scope'))
      const scopes = startingScopes(limits)
      return {
        client: clientName(client, clientId),
        assistant: assistantFor(client, clientId),
        redirectHost,
        loopback,
        scopes,
        limits
      }
    },

    /** The owner's answer on the consent page: where the browser goes next (the assistant's
        callback, with the code or access_denied). */
    async consent(signed: string, sessionToken: string, accept: boolean, picked?: unknown) {
      const q = new URLSearchParams(signed)
      const limits = scopesFrom(q.get('scope'))
      const scopes = atMost(cleanTokenScopes(picked), limits)
      if (accept && grantsNothing(scopes))
        throw new ScopeError(400, 'nothing-granted', 'a connection needs at least one thing it may see')
      const words = scopeWords(scopes)
      if ((q.get('scope') || '').split(/\s+/).includes('offline_access')) words.push('offline_access')
      try {
        const r = await auth.api.oauth2Consent({
          body: { accept, oauth_query: signed, ...(accept ? { scope: words.join(' ') } : {}) },
          headers: bearer(sessionToken)
        })
        return { ok: true as const, redirect: r.url, scopes }
      } catch (e) {
        if (isApiError(e)) return { ok: false as const, status: 400, error: errorText(e) }
        throw e
      }
    },

    /** The connection `userId` has with the client `clientId`, or null. */
    async connection(clientId: string, userId: string): Promise<Grant | null> {
      const ctx = await ready
      const consent = await ctx.adapter.findOne<Row>({
        model: 'oauthConsent',
        where: [
          { field: 'clientId', value: clientId },
          { field: 'userId', value: userId }
        ]
      })
      return consent ? connectionGrant(consent) : null
    },

    /** POST /api/oauth/register (RFC 7591, only with OAUTH_REGISTRATION=on), answered by Better Auth. */
    async register(body: string) {
      const res = await call('oauth2/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body
      })
      return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> }
    },

    /** POST /api/oauth/token, answered by Better Auth as it is. */
    async token(body: string, headers: Record<string, string | undefined>) {
      const h = new Headers({ 'content-type': 'application/x-www-form-urlencoded' })
      for (const k of ['authorization', 'dpop']) {
        const v = headers[k]
        if (v) h.set(k, v)
      }
      const res = await call('oauth2/token', { method: 'POST', headers: h, body })
      return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> }
    },

    /** RFC 7009: an assistant that disconnects ends its connection with either of its tokens.
        Returns the connection that ended, if any. */
    async revokeToken(value: string, clientId: string | null): Promise<Grant | null> {
      const ctx = await ready
      let row: Row | null = null
      if (value.startsWith(REFRESH_PREFIX))
        row = await ctx.adapter.findOne<Row>({
          model: 'oauthRefreshToken',
          where: [{ field: 'token', value: grantHash(value.slice(REFRESH_PREFIX.length), 'refresh_token') }]
        })
      else if (value.startsWith(ACCESS_PREFIX))
        row = await ctx.adapter.findOne<Row>({
          model: 'oauthAccessToken',
          where: [{ field: 'token', value: grantHash(value.slice(ACCESS_PREFIX.length), 'access_token') }]
        })
      if (!row || typeof row.userId !== 'string' || (clientId && clientId !== row.clientId)) return null
      const consent = await ctx.adapter.findOne<Row>({
        model: 'oauthConsent',
        where: [
          { field: 'clientId', value: String(row.clientId) },
          { field: 'userId', value: row.userId }
        ]
      })
      const g = consent ? await connectionGrant(consent) : null
      await endConnection(String(row.clientId), row.userId)
      return g
    },

    /** Removes what has run out: keys past their end, access tokens past theirs. */
    async sweep(now = Date.now()) {
      const ctx = await ready
      const past: Where[] = [{ field: 'expiresAt', value: new Date(now), operator: 'lt' }]
      await ctx.adapter.deleteMany({ model: 'apikey', where: past })
      await ctx.adapter.deleteMany({ model: 'oauthAccessToken', where: past })
    },

    /** A one-time random id, for the consent page's address. */
    newId: () => crypto.randomBytes(18).toString('base64url')
  }
}

/** What Better Auth throws for a refusal (its APIError, or better-call's). */
interface ApiError {
  statusCode: number
  body?: unknown
  message?: string
  headers?: { get?: (name: string) => string | null }
}
const isApiError = (e: unknown): e is ApiError =>
  !!e && typeof e === 'object' && typeof (e as { statusCode?: unknown }).statusCode === 'number'
function errorText(e: ApiError): string {
  const b = (e.body ?? {}) as { error_description?: unknown; message?: unknown; error?: unknown }
  for (const v of [b.error_description, b.message, b.error, e.message]) if (typeof v === 'string' && v) return v
  return 'refused'
}
