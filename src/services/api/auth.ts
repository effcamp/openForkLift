/* Sign-in through Better Auth (issue #240): the owner's password, and every browser and phone
 * signed in. Tables in core (packages/db schema.ts, `auth_*`).
 *
 * What Better Auth does here: it keeps the credential (the argon2id hash password.ts makes, as
 * it is, so a password set before carries over), checks a password at sign-in, makes and looks up
 * sessions with their sliding expiry, and lists and ends them. What stays ours, in server.ts: the
 * routes (POST /api/login/*, the same as before, so the app is unchanged), the sign-in throttle,
 * the audit log and "Recent sign-ins", the CSRF rule, and the password policy. Better Auth's own
 * HTTP endpoints are not mounted: nothing outside these functions reaches it.
 *
 * One change to how Better Auth stores things: a session's token is kept as its SHA-256
 * (`hashTokens` below), as core.sessions did, so a copy of the database cannot be replayed as a
 * session. That is also what lets the sessions from before carry over (importSessions): their
 * hashes are what core.sessions held. */
import crypto from 'node:crypto'
import type { Where } from 'better-auth'
import { betterAuth } from 'better-auth/minimal'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { bearer } from 'better-auth/plugins/bearer'
import { APIError } from 'better-auth/api'
import { apiKey } from '@better-auth/api-key'
import { oauthProvider } from '@better-auth/oauth-provider'
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider'
import { cimd } from '@better-auth/cimd'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import type { Db } from '@forklift/db'
import { schema } from '@forklift/db'

export type SessionKind = 'browser' | 'device'
/** A session as server.ts uses it: never the token, never its hash. */
export interface AuthSession {
  id: string
  userId: string
  kind: SessionKind
  label: string
  created: number
  lastUsed: number
  expiresAt: number
}
/** A row of the old core.sessions (sessions.ts before #240), as the import reads it. */
export interface LegacySession {
  id?: unknown
  h?: unknown
  userId?: unknown
  kind?: unknown
  label?: unknown
  created?: unknown
  lastUsed?: unknown
  exp?: unknown
  /** The hash of a replacement token the old monthly rotation had offered and not seen used. */
  nh?: unknown
}

const DAY_S = 86400
const HOUR_MS = 3600000
const CACHE_MS = 60000
const sha = (t: string) => crypto.createHash('sha256').update(t).digest('hex')
/** The e-mail Better Auth requires: a placeholder, never shown or mailed. */
export const placeholderEmail = (id: string) => `${id}@forklift.invalid`

type AnyAdapter = Record<string, unknown> & {
  transaction?: (cb: (trx: AnyAdapter) => Promise<unknown>) => Promise<unknown>
}
type Call = { model?: string; where?: Where[]; data?: Record<string, unknown>; update?: Record<string, unknown> }

/** The adapter with the session token hashed on its way to the database, and given back as it
    was asked for on the way out. Only the `session` model is touched. */
export function hashTokens(a: AnyAdapter): AnyAdapter {
  const out: AnyAdapter = { ...a }
  for (const name of [
    'create',
    'findOne',
    'findMany',
    'count',
    'update',
    'updateMany',
    'delete',
    'deleteMany',
    'consumeOne',
    'incrementOne'
  ]) {
    if (typeof a[name] !== 'function') continue
    const fn = a[name] as (call: Call) => Promise<unknown>
    out[name] = async (call: Call) => {
      if (call?.model !== 'session') return fn.call(a, call)
      let plain: string | null = null
      const next: Call = { ...call }
      if (call.where)
        next.where = call.where.map(w => {
          if (w.field !== 'token') return w
          if (typeof w.value === 'string' && (!w.operator || w.operator === 'eq')) plain = w.value
          const value = Array.isArray(w.value) ? w.value.map(v => sha(String(v))) : sha(String(w.value))
          return { ...w, value }
        })
      for (const k of ['data', 'update'] as const) {
        const d = call[k]
        if (d && typeof d.token === 'string') {
          if (k === 'data') plain = d.token
          next[k] = { ...d, token: sha(d.token) }
        }
      }
      const res = await fn.call(a, next)
      // Better Auth reads the token back from what it gets (to refresh the session, to set the
      // cookie): it gets the one it asked with. A list keeps the hashes, which open nothing.
      if (plain && res && typeof res === 'object' && !Array.isArray(res) && 'token' in res)
        return { ...res, token: plain }
      return res
    }
  }
  if (typeof a.transaction === 'function') {
    const tx = a.transaction
    out.transaction = cb => tx.call(a, trx => cb(hashTokens(trx)))
  }
  return out
}

export interface AuthOptions {
  db: Db
  /** The server's own secret (DATA/secret): Better Auth's key is derived from it. */
  secret: string
  /** How long a browser stays signed in after its last use. */
  sessionDays: number
  /** How long a phone stays signed in after its last use. */
  deviceIdleDays: number
  /** Most sessions an account keeps: past it, the least recently used go. */
  maxSessions: number
  /** Our argon2id (password.ts). */
  hash: (pw: string) => Promise<string>
  verify: (pw: string, stored: string) => Promise<boolean>
  maxPasswordLength: number
  /** Scoped tokens and the assistants' sign-in (grants.ts). Without it, neither is set up. */
  grants?: GrantOptions
}

/** How the connector sign-in is set up (grants.ts, docs/MCP_REMOTE.md). */
export interface GrantOptions {
  /** The OAuth issuer: the address Claude reaches (MCP_PUBLIC_URL, else ORIGIN), with BASE_PATH. */
  issuer: string
  /** The MCP endpoint the tokens are for (RFC 8707 `resource`). */
  resource: string
  /** Every scope word a client may ask for (grants.ts SCOPES). */
  scopes: string[]
  /** RFC 7591 registration, for clients with no metadata document. Off unless OAUTH_REGISTRATION=on. */
  registration: boolean
  /** Whether a client metadata document's address may sign in (OAUTH_CLIENT_HOSTS). */
  clientAllowed: (clientIdUrl: string) => boolean
  /** How the metadata documents are fetched; tests pass their own. */
  fetchMetadata?: ClientMetadataResourceFetch
}
/** The prefixes of what the sign-in hands out. server.ts tells a session from them by these. */
export const KEY_PREFIX = 'ogt_'
export const ACCESS_PREFIX = 'oat_'
export const REFRESH_PREFIX = 'ort_'
/** How a connector's access token and refresh token are kept: a SHA-256, never the value. */
export const grantHash = (token: string, type: string) =>
  crypto.createHash('sha256').update(`forklift-${type}:${token}`).digest('hex')
const DAY = 86400

/* Scoped tokens (api-key) and the assistants' OAuth 2.1 sign-in (oauth-provider + cimd). What they
   are for, and what server.ts does with them, is in grants.ts. */
function grantPlugins(g: GrantOptions) {
  return [
    apiKey({
      defaultPrefix: KEY_PREFIX,
      // 256 random bits, as before: `ogt_` and 43 base64url characters.
      customKeyGenerator: ({ prefix }) => (prefix ?? KEY_PREFIX) + crypto.randomBytes(32).toString('base64url'),
      // The prefix and six characters, which a list shows to tell two tokens apart.
      startingCharactersConfig: { shouldStore: true, charactersLength: KEY_PREFIX.length + 6 },
      maximumNameLength: 60,
      enableMetadata: true,
      keyExpiration: { defaultExpiresIn: null, minExpiresIn: 1, maxExpiresIn: 366 },
      // The budget per token is ours (server.ts TOKEN_READS), kept in memory.
      rateLimit: { enabled: false }
    }),
    oauthProvider({
      // Never served: server.ts turns either into the app's own consent page (#/connect/<id>).
      loginPage: '/oauth/login',
      consentPage: '/oauth/consent',
      scopes: g.scopes,
      // Opaque tokens, looked up on every call: ending a connection ends it at once.
      disableJwtPlugin: true,
      accessTokenExpiresIn: 3600,
      // The connection lasts while it is used: each refresh rotates the token and moves this on.
      refreshTokenExpiresIn: 90 * DAY,
      // A refresh answer lost on the way may be asked again for a minute.
      refreshTokenReuseInterval: 60,
      storeTokens: { hash: grantHash },
      prefix: { opaqueAccessToken: ACCESS_PREFIX, refreshToken: REFRESH_PREFIX },
      resources: [{ identifier: g.resource, name: 'ForkLift MCP' }],
      resourceSeedMode: 'merge',
      enforcePerClientResources: false,
      allowDynamicClientRegistration: g.registration,
      allowUnauthenticatedClientRegistration: g.registration,
      clientRegistrationDefaultApplicationType: 'infer'
    }),
    cimd({
      fetchClientMetadataResource: g.fetchMetadata ?? fetchClientMetadataResource,
      isMetadataDocumentUrlAllowed: url => g.clientAllowed(url)
    })
  ]
}

type ProfileUser = { id: string; name?: unknown; pw?: { h?: unknown } }

/** The parts of Better Auth's context the one-time imports use. */
interface Internal {
  internalAdapter: {
    findUserById(id: string): Promise<unknown>
    createUser(
      user: { id: string; name: string; email: string; emailVerified: boolean },
      ctx: { method: 'admin' }
    ): Promise<unknown>
    findAccounts(userId: string): Promise<{ providerId: string; password?: string | null | undefined }[]>
    linkAccount(account: { userId: string; providerId: string; accountId: string; password: string }): Promise<unknown>
  }
}

/** Every profile as a Better Auth user (same id), and its password hash as a credential when
    Better Auth has none yet. Returns the hash Better Auth holds for each, which wins. */
async function syncUsers(ctx: Internal, users: readonly ProfileUser[]) {
  const hashes = new Map<string, string>()
  for (const u of users) {
    if (!(await ctx.internalAdapter.findUserById(u.id)))
      await ctx.internalAdapter.createUser(
        {
          id: u.id,
          name: typeof u.name === 'string' && u.name ? u.name : 'Owner',
          email: placeholderEmail(u.id),
          emailVerified: true
        },
        { method: 'admin' }
      )
    const acct = (await ctx.internalAdapter.findAccounts(u.id)).find(a => a.providerId === 'credential')
    if (acct?.password) hashes.set(u.id, acct.password)
    else if (typeof u.pw?.h === 'string') {
      await ctx.internalAdapter.linkAccount({
        userId: u.id,
        providerId: 'credential',
        accountId: u.id,
        password: u.pw.h
      })
      hashes.set(u.id, u.pw.h)
    }
  }
  return hashes
}

/** The sessions from core.sessions (their token hashes, kind, label and expiry), once. A
    phone's had no expiry: it gets `deviceIdleDays` from its last use. */
async function importSessions(o: AuthOptions, ctx: Internal, list: readonly LegacySession[], now: number) {
  let n = 0
  for (const r of list) {
    if (typeof r.id !== 'string' || typeof r.h !== 'string' || typeof r.userId !== 'string') continue
    if (!(await ctx.internalAdapter.findUserById(r.userId))) continue
    const kind: SessionKind = r.kind === 'device' ? 'device' : 'browser'
    const lastUsed = typeof r.lastUsed === 'number' ? r.lastUsed : now
    const exp = kind === 'device' ? lastUsed + o.deviceIdleDays * DAY_S * 1000 : typeof r.exp === 'number' ? r.exp : 0
    if (exp <= now) continue
    const created = typeof r.created === 'number' ? r.created : lastUsed
    // Straight into the table: the hash is already what hashTokens would store. A phone that
    // was handed a replacement token may send only that one from now on: it comes too.
    const tokens = [r.h, ...(kind === 'device' && typeof r.nh === 'string' ? [r.nh] : [])]
    for (const [i, token] of tokens.entries())
      await o.db
        .insert(schema.authSession)
        .values({
          id: i ? `${r.id}_n` : r.id,
          token,
          userId: r.userId,
          expiresAt: new Date(exp),
          kind,
          label: typeof r.label === 'string' ? r.label : '',
          createdAt: new Date(created),
          updatedAt: new Date(lastUsed)
        })
        .onConflictDoNothing()
    n++
  }
  return n
}

export function createAuth(o: AuthOptions) {
  const secret = Buffer.from(crypto.hkdfSync('sha256', o.secret, 'forklift', 'better-auth', 32)).toString('hex')
  const base = drizzleAdapter(o.db, {
    provider: 'pg',
    schema: {
      user: schema.authUser,
      session: schema.authSession,
      account: schema.authAccount,
      verification: schema.authVerification,
      apikey: schema.authApiKey,
      oauthClient: schema.authOauthClient,
      oauthResource: schema.authOauthResource,
      oauthClientResource: schema.authOauthClientResource,
      oauthRefreshToken: schema.authOauthRefreshToken,
      oauthAccessToken: schema.authOauthAccessToken,
      oauthConsent: schema.authOauthConsent,
      oauthClientAssertion: schema.authOauthClientAssertion
    }
  })
  const auth = betterAuth({
    appName: 'ForkLift',
    // Only reached through auth.api from server.ts. The connector sign-in names it as its issuer.
    baseURL: o.grants?.issuer ?? 'http://forklift.invalid',
    basePath: '/',
    secret,
    telemetry: { enabled: false },
    // The throttle is ours (server.ts passwordAttempt), and so is the CSRF rule.
    rateLimit: { enabled: false },
    database: (options: Parameters<typeof base>[0]) =>
      hashTokens(base(options) as unknown as AnyAdapter) as unknown as ReturnType<typeof base>,
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      // The policy (length, common passwords) is checked where a password is set (passwordProblem).
      minPasswordLength: 1,
      maxPasswordLength: o.maxPasswordLength,
      password: { hash: o.hash, verify: ({ hash, password }) => o.verify(password, hash) }
    },
    session: {
      expiresIn: o.sessionDays * DAY_S,
      updateAge: 3600,
      additionalFields: {
        kind: { type: 'string', required: false, defaultValue: 'browser', input: false },
        label: { type: 'string', required: false, defaultValue: '', input: false }
      }
    },
    advanced: { database: { generateId: () => crypto.randomBytes(12).toString('base64url') } },
    logger: { disabled: true },
    // A token in an Authorization header, which is how server.ts hands every token over.
    plugins: [bearer(), ...(o.grants ? grantPlugins(o.grants) : [])]
  })
  const ready = auth.$context

  const toSession = (r: Record<string, unknown>): AuthSession => ({
    id: String(r.id),
    userId: String(r.userId),
    kind: r.kind === 'device' ? 'device' : 'browser',
    label: typeof r.label === 'string' ? r.label : '',
    created: new Date(r.createdAt as string).getTime(),
    lastUsed: new Date(r.updatedAt as string).getTime(),
    expiresAt: new Date(r.expiresAt as string).getTime()
  })

  /** The rows of `userId`, newest use first. */
  async function rows(userId: string) {
    const ctx = await ready
    return ctx.adapter.findMany<Record<string, unknown>>({
      model: 'session',
      where: [{ field: 'userId', value: userId }],
      sortBy: { field: 'updatedAt', direction: 'desc' }
    })
  }

  // What find() answered lately, by the token's hash, for CACHE_MS: one lookup through Better Auth
  // costs about 3 ms, and the app sends a burst of calls. This process is the only one that ends
  // sessions, and every way it does (revoke, revokeAll, sweep, removeUser) forgets them here first.
  const seen = new Map<string, { s: AuthSession; until: number }>()
  // Moves on with every forget: a lookup that started before one does not cache what it found.
  let epoch = 0
  const forget = (match: (s: AuthSession) => boolean) => {
    epoch++
    for (const [k, v] of seen) if (match(v.s)) seen.delete(k)
  }

  /** Past `maxSessions`, the least recently used of `userId`'s sessions end: browsers first, a
      phone only once no browser is left to go. */
  async function cap(userId: string) {
    const list = await rows(userId)
    if (list.length <= o.maxSessions) return
    const byKeep = [...list.filter(r => r.kind === 'device'), ...list.filter(r => r.kind !== 'device')]
    const gone = byKeep.slice(o.maxSessions)
    forget(s => gone.some(r => r.id === s.id))
    const ctx = await ready
    for (const r of gone) await ctx.adapter.delete({ model: 'session', where: [{ field: 'id', value: String(r.id) }] })
  }

  return {
    auth,

    /** Every profile as a Better Auth user (same id), and its password hash as a credential when
        Better Auth has none yet. Returns the hash Better Auth holds for each, which wins. */
    syncUsers: async (users: readonly ProfileUser[]) => syncUsers(await ready, users),

    /** The sessions from core.sessions (their token hashes, kind, label and expiry), once. A
        phone's had no expiry: it gets `deviceIdleDays` from its last use. */
    importSessions: async (list: readonly LegacySession[], now = Date.now()) =>
      importSessions(o, await ready, list, now),

    /** The password checked by Better Auth, and a session made for it: its token, or null for a
        wrong password. `email` names the account (placeholderEmail). */
    async signIn(
      userId: string,
      password: string,
      { kind, label, userAgent }: { kind: SessionKind; label: string; userAgent?: string | undefined }
    ) {
      let token: string
      try {
        const r = await auth.api.signInEmail({
          body: { email: placeholderEmail(userId), password },
          headers: new Headers(userAgent ? { 'user-agent': userAgent } : {})
        })
        token = r.token
      } catch (e) {
        if (e instanceof APIError && (e.statusCode === 401 || e.statusCode === 400)) return null
        throw e
      }
      const ctx = await ready
      const extra = kind === 'device' ? { expiresAt: new Date(Date.now() + o.deviceIdleDays * DAY_S * 1000) } : {}
      const row = await ctx.internalAdapter.updateSession(token, { kind, label, ...extra })
      return { token, session: toSession(row as Record<string, unknown>) }
    },

    /** A session for `userId` with no password asked: the first owner, just made. */
    async createSession(
      userId: string,
      { kind, label, userAgent }: { kind: SessionKind; label: string; userAgent?: string | undefined }
    ) {
      const ctx = await ready
      const expiresAt = new Date(Date.now() + (kind === 'device' ? o.deviceIdleDays : o.sessionDays) * DAY_S * 1000)
      const made = await ctx.internalAdapter.createSession(userId, false, userAgent ? { userAgent } : {})
      // kind and label are not taken at creation (`input: false`), so they follow, as in signIn.
      const row = await ctx.internalAdapter.updateSession(made.token, { kind, label, expiresAt })
      return { token: made.token, session: toSession(row as Record<string, unknown>) }
    },

    /** The session a token stands for, or null. Better Auth checks the expiry and slides a
        browser's along; a phone's slides here, by `deviceIdleDays`. */
    async find(token: string): Promise<AuthSession | null> {
      if (!token || token.length > 512) return null
      const key = sha(token)
      const now = Date.now()
      const hit = seen.get(key)
      if (hit && hit.until > now && hit.s.expiresAt > now) return { ...hit.s }
      seen.delete(key)
      const asked = epoch
      const r = await auth.api.getSession({ headers: new Headers({ authorization: `Bearer ${token}` }) })
      if (!r) return null
      const s = toSession(r.session)
      // A phone's expiry is `deviceIdleDays` from its last use, either way: Better Auth's own
      // refresh moves every session to `sessionDays`, which may be the longer of the two.
      if (s.kind === 'device') {
        const until = Date.now() + o.deviceIdleDays * DAY_S * 1000
        if (Math.abs(s.expiresAt - until) > HOUR_MS) {
          const ctx = await ready
          await ctx.internalAdapter.updateSession(token, { expiresAt: new Date(until) })
          s.expiresAt = until
          s.lastUsed = Date.now()
        }
      }
      if (seen.size >= 1000) seen.clear()
      if (asked === epoch) seen.set(key, { s: { ...s }, until: now + CACHE_MS })
      return s
    },

    /** Called once a new session is kept (server.ts signedIn): see cap above. */
    cap,

    /** Settings → Devices: `userId`'s sessions, the one asking marked `current`. */
    async list(userId: string, currentId: string | null) {
      const now = Date.now()
      return (await rows(userId))
        .map(toSession)
        .filter(s => s.expiresAt > now)
        .map(s => ({
          id: s.id,
          kind: s.kind,
          label: s.label,
          created: s.created,
          lastUsed: s.lastUsed,
          ...(s.id === currentId ? { current: true as const } : {})
        }))
    },

    /** Ends one session of `userId`; false when it has none by that id. */
    async revoke(userId: string, id: string) {
      const ctx = await ready
      const r = await ctx.adapter.findOne<Record<string, unknown>>({
        model: 'session',
        where: [{ field: 'id', value: id }]
      })
      if (!r || r.userId !== userId) return null
      forget(s => s.id === id)
      await ctx.adapter.delete({ model: 'session', where: [{ field: 'id', value: id }] })
      return toSession(r)
    },

    /** Ends every session of `userId` but `keepId`. */
    async revokeAll(userId: string, keepId: string | null = null) {
      forget(s => s.userId === userId && s.id !== keepId)
      const ctx = await ready
      const where: Where[] = [{ field: 'userId', value: userId }]
      if (keepId) where.push({ field: 'id', value: keepId, operator: 'ne' })
      await ctx.adapter.deleteMany({ model: 'session', where })
    },

    /** The expired sessions, removed; returned for the audit log. */
    async sweep(now = Date.now()) {
      const ctx = await ready
      const where: Where[] = [{ field: 'expiresAt', value: new Date(now), operator: 'lt' }]
      seen.clear()
      const gone = await ctx.adapter.findMany<Record<string, unknown>>({ model: 'session', where })
      if (gone.length) await ctx.adapter.deleteMany({ model: 'session', where })
      return gone.map(toSession)
    },

    /** A new password hash for `userId` (made by password.ts), as Better Auth's credential. */
    async setPassword(userId: string, hash: string) {
      const ctx = await ready
      const acct = (await ctx.internalAdapter.findAccounts(userId)).find(a => a.providerId === 'credential')
      if (acct) await ctx.internalAdapter.updatePassword(userId, hash)
      else
        await ctx.internalAdapter.linkAccount({ userId, providerId: 'credential', accountId: userId, password: hash })
    },

    /** The password hash Better Auth holds for `userId`, or null. */
    async passwordHash(userId: string) {
      const ctx = await ready
      return (await ctx.internalAdapter.findAccounts(userId)).find(a => a.providerId === 'credential')?.password ?? null
    },

    /** A profile is gone: its Better Auth user goes, and its sessions and credential with it. */
    async removeUser(userId: string) {
      forget(s => s.userId === userId)
      const ctx = await ready
      await ctx.internalAdapter.deleteUser(userId)
    }
  }
}
export type Auth = ReturnType<typeof createAuth>

export const MAX_LABEL = 60
/** A device's name as the phone app sends it: no control characters, at most MAX_LABEL long. */
export const cleanLabel = (v: unknown): string =>
  typeof v === 'string'
    ? v
        // oxlint-disable-next-line no-control-regex -- control characters are what it takes out
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, MAX_LABEL)
    : ''
