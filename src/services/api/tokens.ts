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
 * Scopes use the categories of trainer sharing (trainers/scopes.js), each `off`, `view` or `apply`
 * (no `suggest`: a program has nobody to ask). What a category covers in the document is
 * KEY_CATEGORY below; a key no category names is a setting, readable by any token that reads
 * anything and writable by none, and the keys in NEVER are not handed to any token at all. */

export const TOKEN_LEVELS = ['off', 'view', 'apply'] as const
export type TokenLevel = (typeof TOKEN_LEVELS)[number]
export type TokenCategory = 'workouts' | 'plans' | 'bodyweight' | 'measurements' | 'notes' | 'nutrition' | 'reports'
export type Scopes = Record<TokenCategory, TokenLevel>
const isLevel = (v: unknown): v is TokenLevel => (TOKEN_LEVELS as readonly unknown[]).includes(v)
// The categories a token can hold, each with the most it can reach. Photos and the derived trainer
// numbers are not offered: a program has no use for them here. Nutrition is not in the document:
// it is read and logged through the `tokenFood` procedures (trpc/token-food.ts). Nor are problem
// reports (trpc/token-reports.ts), where `apply` closes one.
export const TOKEN_CATEGORIES: readonly { id: TokenCategory; max: TokenLevel }[] = [
  { id: 'workouts', max: 'apply' },
  { id: 'plans', max: 'apply' },
  { id: 'bodyweight', max: 'apply' },
  { id: 'measurements', max: 'apply' },
  { id: 'notes', max: 'view' },
  { id: 'nutrition', max: 'apply' },
  { id: 'reports', max: 'apply' }
]
export const TOKEN_CATEGORY_IDS = TOKEN_CATEGORIES.map(c => c.id)
export const TOKENS_MAX = 10
export const TOKEN_DAYS = [7, 30, 90, 365, 0] // 0: until revoked
export const DEFAULT_DAYS = 90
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
