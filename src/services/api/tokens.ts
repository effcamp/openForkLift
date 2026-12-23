/* What a scoped token may reach (docs/API_TOKENS.md): a key a person makes in Settings for one
 * program (an AI client over MCP, a planner, a script), or an assistant's connection (grants.ts).
 * Either reaches only what was ticked, never more than the profile itself may do, and nothing
 * outside that profile. Making, storing and checking them is Better Auth's (grants.ts); this
 * file says what a set of scopes may read and write.
 *
 *   scopedState(S, scopes)        → the part of a document a token may read
 *   mergeScoped(cur, sent, scopes) → the stored document with the token's write in it,
 *                                    or a ScopeError naming the first key it may not write
 *
 * Scopes go by category (@forklift/contract/tokens), each `off`, `view` or `apply`
 * (no `suggest`: a program has nobody to ask). What a category covers in the document is declared
 * in core's synced.ts (`token`); a key no category names is a setting, readable by any token that reads
 * anything and writable by none, and the keys in NEVER are not handed to any token at all. */

import { declared, tokenParts } from '@forklift/core/synced'
import { TOKEN_CATEGORIES, TOKEN_LEVELS, type TokenCategory, type TokenLevel } from '@forklift/contract/tokens'

export type Scopes = Record<TokenCategory, TokenLevel>
const isLevel = (v: unknown): v is TokenLevel => (TOKEN_LEVELS as readonly unknown[]).includes(v)
export const TOKEN_CATEGORY_IDS = TOKEN_CATEGORIES.map(c => c.id)
export const TOKENS_MAX = 10
export const DEFAULT_DAYS = 90
const rank = (lv: unknown) => Math.max(0, isLevel(lv) ? TOKEN_LEVELS.indexOf(lv) : -1)

// What the server keeps in a document, and what is linked to it, is handed to no token, whatever it holds. What of the
// profile no token gets is declared with it (core/synced.ts, `token: 'none'`): pictures and videos, recordings, the gym
// check-in cards with the code that opens the turnstile, the live workout.
const NEVER = new Set(['coach', 'integrations', '_unstamped', '_prior', 'deleted', 'edited', 'undone'])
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
export type ScopesIn = Partial<Record<string, unknown>> | null | undefined
export const grantsNothing = (scopes: ScopesIn): boolean => TOKEN_CATEGORY_IDS.every(id => rank(scopes?.[id]) === 0)
/** Whether `scopes` hold `category` at `level` or more. */
export const allows = (scopes: ScopesIn, category: string, level: TokenLevel): boolean =>
  (TOKEN_CATEGORY_IDS as readonly string[]).includes(category) && rank(scopes?.[category]) >= rank(level)

/* ---------- what a token sees and writes ---------- */

// The categories a key belongs to; null for a setting, false for a key no token gets.
function keyClass(k: string): TokenCategory[] | 'book' | false | null {
  const parts = tokenParts(declared(k))
  if (NEVER.has(k) || NEVER_RE.test(k) || parts.includes('none')) return false
  if (BOOK.has(k)) return 'book'
  return parts.includes('any') ? null : (parts as TokenCategory[])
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

/* What a scale measured besides the weight is kept on its weigh-in, and is a measurement of the body all the same: a token
   for body weight alone gets the weigh-in without it, and a write of such a token leaves it as it was. */
type Day = { ins?: unknown } | null
type Read = { id?: unknown; body?: unknown } | null
const eachReading = (days: unknown, fn: (r: NonNullable<Read>) => Read): unknown =>
  !Array.isArray(days)
    ? days
    : (days as Day[]).map(day =>
        day && Array.isArray(day.ins) ? { ...day, ins: (day.ins as Read[]).map(r => (r ? fn(r) : r)) } : day
      )
const shownTo = (k: string, v: unknown, scopes: ScopesIn): unknown =>
  k !== 'bodyweight' || allows(scopes, 'measurements', 'view') ? v : eachReading(v, ({ body: _, ...r }) => r)
function withBodies(k: string, sent: unknown, was: unknown, scopes: ScopesIn): unknown {
  if (k !== 'bodyweight' || allows(scopes, 'measurements', 'apply')) return sent
  const bodies = new Map<unknown, unknown>()
  eachReading(was, r => {
    bodies.set(r.id, r.body)
    return r
  })
  return eachReading(sent, ({ body: _, ...r }) => (bodies.get(r.id) ? { ...r, body: bodies.get(r.id) } : r))
}

/** The part of document `S` a token with `scopes` may read. A read-only setting rides along. */
export function scopedState(S: unknown, scopes: ScopesIn): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!S || typeof S !== 'object' || Array.isArray(S)) return out
  for (const [k, v] of Object.entries(S)) if (readable(k, scopes)) out[k] = shownTo(k, v, scopes)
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
      if (!same(shownTo(k, base[k], scopes), v)) {
        // oxlint-disable-next-line typescript/no-dynamic-delete -- the document's keys are data
        if (v === undefined) delete next[k]
        else next[k] = JSON.parse(JSON.stringify(withBodies(k, v, base[k], scopes))) as unknown
        const parts = keyClass(k)
        for (const c of Array.isArray(parts) ? parts : []) if (allows(scopes, c, 'apply')) touched.add(c)
      }
      continue
    }
    if (readable(k, scopes) && same(shownTo(k, base[k], scopes), v)) continue
    throw new ScopeError(403, 'scope', `this token may not change ${JSON.stringify(k).slice(0, 60)}`)
  }
  return { next, touched: [...touched] }
}
