/* Scoped access tokens (docs/API_TOKENS.md): a key a person makes in Settings for one program
 * (an AI client over MCP, a planner, a script) that reaches only what they ticked, never more
 * than the profile itself may do, and nothing outside that profile.
 *
 *   createToken(db, user, { name, scopes, days })   → { token, row }  (the token is shown once)
 *   findToken(db, token, ownerOf)                   → row or null, compared in constant time
 *   scopedState(S, scopes)                          → the part of a document a token may read
 *   mergeScoped(cur, sent, scopes)                  → the stored document with the token's write in it,
 *                                                     or a ScopeError naming the first key it may not write
 *
 * A token is `ogt_` and 256 random bits. Only its SHA-256 is stored (`db.apiTokens[].h`), so a
 * copy of db.json holds nothing that works. Like a watch link it carries the account's session
 * version: "sign out everywhere", a new password, a disabled or deleted account end it with every
 * session. It never stands in for a session: readSession() does not know it, so no route but the
 * token routes in server.ts answers to it, and none of those is an admin, trainer or account route.
 *
 * Scopes use the categories of trainer sharing (trainers/scopes.js), each `off`, `view` or `apply`
 * (no `suggest`: a program has nobody to ask). What a category covers in the document is
 * KEY_CATEGORY below; a key no category names is a setting, readable by any token that reads
 * anything and writable by none, and the keys in NEVER are not handed to any token at all. */
import crypto from 'node:crypto'

export const TOKEN_PREFIX = 'ogt_'
export const TOKEN_LEVELS = ['off', 'view', 'apply'] as const
export type TokenLevel = (typeof TOKEN_LEVELS)[number]
export type TokenCategory = 'workouts' | 'plans' | 'bodyweight' | 'measurements' | 'notes' | 'nutrition'
export type Scopes = Record<TokenCategory, TokenLevel>
/** A connector sign-in's record of who connected (oauth.ts). */
export interface ConnectorInfo {
  assistant?: string
  /** The OAuth client's id. */
  client?: string
  name?: string
  /** The hash of the current refresh token, and of the one it replaced. */
  rh?: string
  prh?: string | undefined
  /** When the refresh token was last rotated. */
  rotated?: number
  [field: string]: unknown
}
/** One row of db.apiTokens. */
export interface TokenRow {
  id: string
  userId: string
  sv: number
  h: string
  hint: string
  name: string
  scopes: Scopes
  created: number
  exp: number | null
  used: number | null
  /** A connector's access token's own end (oauth.ts). */
  aexp?: number
  /** A calendar feed address from before the feed was removed. */
  kind?: string
  connector?: ConnectorInfo
  [field: string]: unknown
}
export interface TokensDb {
  apiTokens?: TokenRow[]
}
/** What a token's owner must be for it to work. */
export interface TokenOwner {
  id: string
  sv?: number
  disabled?: boolean
}
const isLevel = (v: unknown): v is TokenLevel => (TOKEN_LEVELS as readonly unknown[]).includes(v)
// The categories a token can hold, each with the most it can reach. Photos and the derived trainer
// numbers are not offered: a program has no use for them here. Nutrition is not in the document:
// it is read and logged through the `tokenFood` procedures (trpc/token-food.ts).
export const TOKEN_CATEGORIES: readonly { id: TokenCategory; max: TokenLevel }[] = [
  { id: 'workouts', max: 'apply' },
  { id: 'plans', max: 'apply' },
  { id: 'bodyweight', max: 'apply' },
  { id: 'measurements', max: 'apply' },
  { id: 'notes', max: 'view' },
  { id: 'nutrition', max: 'apply' }
]
export const TOKEN_CATEGORY_IDS = TOKEN_CATEGORIES.map(c => c.id)
export const TOKENS_MAX = 10
export const TOKEN_DAYS = [7, 30, 90, 365, 0] // 0: until revoked
export const DEFAULT_DAYS = 90
const DAY = 86400000
const rank = (lv: unknown) => Math.max(0, isLevel(lv) ? TOKEN_LEVELS.indexOf(lv) : -1)

// The document's keys by category. customEx (the profile's own exercises) belongs to both
// workouts and plans: a logged workout or a routine may need a new one.
export const KEY_CATEGORY: Record<string, TokenCategory[]> = {
  workouts: ['workouts'],
  exWeights: ['workouts'],
  sessionTargets: ['plans'],
  customEx: ['workouts', 'plans'],
  routines: ['plans'],
  week: ['plans'],
  dayPlan: ['plans'],
  queue: ['plans'],
  rotation: ['plans'],
  scheduleMode: ['plans'],
  programmes: ['plans'],
  programme: ['plans'],
  loadKind: ['plans'],
  liftKind: ['plans'],
  barWeights: ['plans'],
  bodyweight: ['bodyweight'],
  targetW: ['bodyweight'],
  rateGoal: ['bodyweight'],
  measurements: ['measurements'],
  customMeasurements: ['measurements'],
  measurementEnabled: ['measurements'],
  bodyComp: ['measurements'],
  dayNotes: ['notes'],
  exNotes: ['notes'],
  gymNotes: ['notes'],
  journalFolders: ['notes'],
  recoverySessions: ['workouts'],
  activities: ['workouts'],
  // Body facts the Tools page and the strength levels read (v1.4.5): personal, so not a setting
  // that rides along with a plans-only token.
  heightCm: ['bodyweight', 'measurements'],
  birthYear: ['bodyweight', 'measurements'],
  sex: ['bodyweight', 'measurements']
}
// Never in a token's read, whatever it holds: pictures and videos (their own category, not
// offered), the Coach's conversation, the live workout, linked services, and the server's notes.
// Your own sounds (`sounds`, v1.4.5) are recordings of yours like the photos. A gym check-in
// card (`gymCards`, and `lastGymCardId` naming the one last shown) holds the code that opens the
// turnstile: no category, and no setting either.
const NEVER = new Set([
  'dayPhotos',
  'exMedia',
  'dayForm',
  'avatar',
  'sounds',
  'gymCards',
  'lastGymCardId',
  'active',
  'coach',
  'integrations',
  '_unstamped',
  '_prior',
  'deleted',
  'edited',
  'undone'
])
const NEVER_RE = /photo|avatar|video|secret|token|password|integration/i
// What the server keeps itself and the token reads along with the document, never writes.
const BOOK = new Set(['_rev', '_wid', '_wids', '_ts'])

export class ScopeError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

// The prefix is upstream's name and stays: changing it would end every token already made.
const sha = (v: string) =>
  crypto
    .createHash('sha256')
    .update('opengym-token:' + v)
    .digest('hex')
/** Two hex digests compared in constant time; false for anything malformed. */
export function sameHash(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || !/^[0-9a-f]{64}$/.test(a) || !/^[0-9a-f]{64}$/.test(b))
    return false
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
}

const nameOf = (v: unknown) =>
  (typeof v === 'string' ? v : '')
    // oxlint-disable-next-line no-control-regex -- control and direction characters are what it takes out
    .replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '')
    .trim()
    .slice(0, 40) || 'API token'

/** A clean scope map: every token category present, each capped at what it can reach. */
export function cleanTokenScopes(input: unknown): Scopes {
  const out: Partial<Scopes> = {}
  for (const c of TOKEN_CATEGORIES) {
    const given = input && typeof input === 'object' ? (input as Record<string, unknown>)[c.id] : undefined
    const want = isLevel(given) ? given : 'off'
    out[c.id] = TOKEN_LEVELS[Math.min(rank(want), rank(c.max))] ?? 'off'
  }
  // Every category was set just above.
  return out as Scopes
}
type ScopesIn = Partial<Record<string, unknown>> | null | undefined
export const grantsNothing = (scopes: ScopesIn): boolean => TOKEN_CATEGORY_IDS.every(id => rank(scopes?.[id]) === 0)
/** Whether `scopes` hold `category` at `level` or more. */
export const allows = (scopes: ScopesIn, category: string, level: TokenLevel): boolean =>
  (TOKEN_CATEGORY_IDS as readonly string[]).includes(category) && rank(scopes?.[category]) >= rank(level)

function prune(db: TokensDb, now: number): TokenRow[] {
  return (db.apiTokens = (db.apiTokens ?? []).filter(r => r && typeof r.h === 'string' && !(r.exp && r.exp <= now)))
}

/** A new token for `user`. Past TOKENS_MAX the profile is told no rather than losing one silently. */
// `evict(row)`: rows that may make room when the profile is at TOKENS_MAX, the least recently
// used first. The connector sign-in (oauth.ts) passes its own earlier connections: Claude
// registers a new client on every fresh connection, so "remove and add the connector again" ten
// times would otherwise end at a consent screen that cannot say yes.
export function createToken(
  db: TokensDb,
  user: TokenOwner,
  {
    name,
    scopes,
    days,
    evict
  }: { name?: unknown; scopes?: unknown; days?: unknown; evict?: ((row: TokenRow) => boolean) | undefined } = {},
  now = Date.now()
): { token: string; row: TokenRow } {
  let rows = prune(db, now)
  const clean = cleanTokenScopes(scopes)
  if (grantsNothing(clean)) throw new ScopeError(400, 'nothing-granted', 'a token needs at least one thing it may see')
  // Ended by an earlier session version: dead for good, so they make room.
  rows = db.apiTokens = rows.filter(r => r.userId !== user.id || r.sv === (user.sv || 0))
  const mine = () => rows.filter(r => r.userId === user.id)
  if (mine().length >= TOKENS_MAX && typeof evict === 'function') {
    const old = mine()
      .filter(evict)
      .sort((a, b) => (a.used || a.created) - (b.used || b.created))[0]
    if (old) rows = db.apiTokens = rows.filter(r => r !== old)
  }
  if (mine().length >= TOKENS_MAX) {
    throw new ScopeError(409, 'too-many', `at most ${TOKENS_MAX} tokens per profile: revoke one first`)
  }
  const d = days == null ? DEFAULT_DAYS : Number(days)
  if (!TOKEN_DAYS.includes(d)) throw new ScopeError(400, 'bad-days', 'days must be one of ' + TOKEN_DAYS.join(', '))
  const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url')
  const row: TokenRow = {
    id: 't_' + crypto.randomBytes(6).toString('hex'),
    userId: user.id,
    sv: user.sv || 0,
    h: sha(token),
    // The first characters after the prefix, so a list can tell two tokens apart. Six of 43
    // base64url characters say nothing useful about the other 37.
    hint: token.slice(TOKEN_PREFIX.length, TOKEN_PREFIX.length + 6),
    name: nameOf(name),
    scopes: clean,
    created: now,
    exp: d ? now + d * DAY : null,
    used: null
  }
  rows.push(row)
  return { token, row }
}

/**
 * The live token row a presented value stands for, or null. `ownerOf(userId)` is the account,
 * or null when it may not sign in. Every stored row is compared, in constant time, so the
 * answer takes as long for a near miss as for a stranger's value.
 */
export function findToken(
  db: TokensDb,
  token: unknown,
  ownerOf: (userId: string) => TokenOwner | null | undefined,
  now = Date.now()
): TokenRow | null {
  if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX) || token.length !== TOKEN_PREFIX.length + 43)
    return null
  const h = sha(token)
  let hit: TokenRow | null = null
  for (const r of db.apiTokens ?? []) if (r && sameHash(r.h, h)) hit = r
  // `aexp`: a connector's access token, which lives a day and is renewed with its refresh token
  // (oauth.ts) while the connection itself runs until `exp`.
  if (!hit || (hit.exp && hit.exp <= now) || (hit.aexp && hit.aexp <= now)) return null
  const owner = ownerOf(hit.userId)
  if (!owner || owner.disabled || (owner.sv || 0) !== hit.sv) return null
  return hit
}

/** A new value for an existing token row (the connector's refresh, oauth.ts): the old value stops
 *  working at once, the row (its id, scopes, end and history) stays. Returns the new value. */
export function rotateToken(row: TokenRow): string {
  const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url')
  row.h = sha(token)
  row.hint = token.slice(TOKEN_PREFIX.length, TOKEN_PREFIX.length + 6)
  return token
}

/** Marks a token used; true when that is worth a save (at most once a minute). */
export function touchToken(row: TokenRow, now = Date.now()): boolean {
  if (row.used && now - row.used < 60000) return false
  row.used = now
  return true
}

/** A profile's tokens as Settings lists them: no hash. Expired ones, and those an earlier session
 *  version (sign out everywhere, a new password) ended, are not listed. */
// A row with a `kind` is a calendar feed address from before the feed was removed: still listed so
// it can be revoked, never taken by a token route (server.ts tokenAuth).
export interface TokenListing {
  id: string
  name: string
  hint: string
  scopes: Scopes
  created: number
  exp: number | null
  used: number | null
  kind?: string
  connector?: { assistant: string; client: string }
}
export const listTokens = (db: TokensDb, user: TokenOwner, now = Date.now()): TokenListing[] =>
  (db.apiTokens ?? [])
    .filter(r => r && r.userId === user.id && r.sv === (user.sv || 0) && !(r.exp && r.exp <= now))
    .map(r => ({
      id: r.id,
      name: r.name,
      hint: r.hint,
      scopes: { ...r.scopes },
      created: r.created,
      exp: r.exp || null,
      used: r.used || null,
      ...(r.kind ? { kind: r.kind } : {}),
      // Made by an assistant's connector sign-in: which assistant (claude, chatgpt, gemini, other).
      ...(r.connector
        ? { connector: { assistant: r.connector.assistant || 'other', client: r.connector.name || '' } }
        : {})
    }))

/** One token gone (`id`), or all of a profile's (no `id`). Returns the rows that went. */
export function revokeTokens(db: TokensDb, userId: string, id: unknown = null): TokenRow[] {
  const gone: TokenRow[] = []
  db.apiTokens = (db.apiTokens ?? []).filter(r => {
    const hit = r?.userId === userId && (id == null || r.id === id)
    if (hit) gone.push(r)
    return !hit
  })
  return gone
}

/* ---------- what a token sees and writes ---------- */

// The categories a key belongs to; null for a setting, false for a key no token gets.
function keyClass(k: string): TokenCategory[] | 'book' | false | null {
  if (NEVER.has(k) || NEVER_RE.test(k)) return false
  if (BOOK.has(k)) return 'book'
  // Own keys only: `constructor` or `__proto__` sent in a document names no category.
  return Object.hasOwn(KEY_CATEGORY, k) ? (KEY_CATEGORY[k] ?? null) : null
}
const readable = (k: string, scopes: ScopesIn) => {
  const c = keyClass(k)
  if (c === false) return false
  if (c === 'book' || c === null) return TOKEN_CATEGORY_IDS.some(id => allows(scopes, id, 'view'))
  return c.some(id => allows(scopes, id, 'view'))
}
const writable = (k: string, scopes: ScopesIn) => {
  const c = keyClass(k)
  return Array.isArray(c) && c.some(id => allows(scopes, id, 'apply'))
}

/** The categories a key belongs to (for the sharing log), or []. */
export const categoriesOf = (k: string): TokenCategory[] => {
  const c = keyClass(k)
  return Array.isArray(c) ? c : []
}

/** The part of document `S` a token with `scopes` may read. A read-only setting rides along. */
export function scopedState(S: unknown, scopes: ScopesIn): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!S || typeof S !== 'object' || Array.isArray(S)) return out
  for (const [k, v] of Object.entries(S)) if (readable(k, scopes)) out[k] = v
  return out
}

/** The categories a token at `scopes` may read, as the sharing log names them. */
export const readCategories = (scopes: ScopesIn): TokenCategory[] =>
  TOKEN_CATEGORY_IDS.filter(id => allows(scopes, id, 'view'))

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * The document after a token's write: a copy of `cur` with every key `sent` carries that the
 * token may write put in. A key it may only read has to come back as it is (a client sends the
 * document it was given), and is then ignored; a key it may not write and changed, or one it
 * could never have read, is refused. Bookkeeping keys are the server's and are ignored.
 * → { next, touched: [categories] }
 */
export function mergeScoped(
  cur: unknown,
  sent: unknown,
  scopes: ScopesIn
): { next: Record<string, unknown>; touched: TokenCategory[] } {
  if (!sent || typeof sent !== 'object' || Array.isArray(sent))
    throw new ScopeError(400, 'bad-state', 'state must be an object')
  const base: Record<string, unknown> = cur && typeof cur === 'object' ? (cur as Record<string, unknown>) : {}
  const next = JSON.parse(JSON.stringify(base)) as Record<string, unknown>
  const touched = new Set<TokenCategory>()
  for (const [k, v] of Object.entries(sent)) {
    if (BOOK.has(k)) continue
    if (writable(k, scopes)) {
      if (!same(base[k], v)) {
        // oxlint-disable-next-line typescript/no-dynamic-delete -- the document's keys are data
        if (v === undefined) delete next[k]
        else next[k] = JSON.parse(JSON.stringify(v)) as unknown
        for (const c of KEY_CATEGORY[k] ?? []) if (allows(scopes, c, 'apply')) touched.add(c)
      }
      continue
    }
    if (readable(k, scopes) && same(base[k], v)) continue
    throw new ScopeError(403, 'scope', `this token may not change ${JSON.stringify(k).slice(0, 60)}`)
  }
  return { next, touched: [...touched] }
}
