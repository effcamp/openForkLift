/* Two copies of the account state, one merged copy.
 *
 * The server refuses a push over a document the device never saw (PUT /api/data with a stale
 * `baseRev` answers 409 and hands back the current document). Before revisions the newer `_ts`
 * simply replaced the other copy wholesale — which is exactly how a desktop tab that sat open
 * all day dropped the workout the phone logged in the meantime. The merge keeps both sides'
 * entries and lets the newer copy decide everything that has no natural union.
 *
 * Rules, by field:
 *   - scalars and settings, `week`, `dayPlan`, `wc`, `reminder`, `queue`, `rotation`, …: each from
 *     the copy that changed it last by its own stamp in `edited` (stampEdits; `week`, `dayPlan`,
 *     exNotes and barWeights per day or per exercise, `programmes` per programme, `modules` per module), from the copy with the newer `_ts` when
 *     neither side stamped it or on a tie
 *   - equipProfiles, gymCards: union by id; of an id that both have, field by field as below
 *   - workouts, routines, customEx, equipProfiles, gymCards: of an id that both have, each field
 *     from the side that changed it last by its own stamp (`_f`, stampEntry / mergeEntry), the
 *     version edited last for every field neither side stamped
 *   - customEx: union by id; of an id that both have, the version edited last by its own `_ts`
 *     (stampCustomEx), the newer copy's on a tie — a photo or link added on one device must not
 *     be lost to the other's copy just because that one logged a set since
 *   - workouts: union by id; of an id that both have, the version edited last by its own `_ts`
 *     (stampWorkout — a workout changed after it was logged: its sets edited, moved to another
 *     day, its length or note corrected), the newer copy's on a tie; sorted by day and start
 *     like every other writer. Its `media` list is the exception: the union by hash of both
 *     copies' lists (the kept version's in its order, then the other's extras), so a photo added
 *     on one device survives the other's edit of the same workout — or its own photo
 *     (mergeWorkoutMedia)
 *   - routines: union by id in the newer copy's order, a routine only the older copy has next to
 *     its neighbour there (unionByNeighbours); of an id that both have, the version
 *     edited last by its own `_ts` (stampRoutines), the newer copy's on a tie
 *   - bodyweight, measurements: union by day, the later-edited (`t`) entry of a day that both have
 *   - favEx: ordered set union, the newer copy first
 *   - exWeights: union by exercise, the better `w` for that exercise — larger for an ordinary
 *     lift, smaller on an assistance machine (a PR logged on the other device must not be
 *     forgotten, whichever way it runs). An exercise in a workout whose edited version was kept
 *     is the exception: the edit may have taken away the set the kept weight came from, so it
 *     is the best of the merged history and of the editing copy's own, and the other copy's
 *     can no longer bring a corrected typo back. exNotes, barWeights: key union
 *   - balanceOverrides, loadKind, plateUse, plates, dbLoad, dumbbells, stackWeights, exUnit, liftKind, dayNotes,
 *     dayPhotos: key union; of a key both have, the entry set last by its own `_ts`, a clear included (mergeStampedMap), the newer
 *     copy's on a tie. For plates and dumbbells the key is the unit, so the inventory of one unit
 *     is kept whole, as last edited; for dayNotes the key is the date, so each day's note is its own
 *   - `_ts`: the later of the two; `_rev` dropped (the server sets it); `active` left to the caller
 *
 * Two rules come before all of these:
 *
 *   - Units. Every weight in a copy is in its `unit`, so two copies in different units are never
 *     merged number by number: one is brought into the other's unit first (sameUnit). The unit
 *     that stays is the one chosen last — `unitSet.at`, stamped by a unit switch — or, with no
 *     stamp to tell, the newer copy's; with `prefer`, the preferred side's. A switch that only
 *     changed the label (`unitSet.convert === false`: the numbers were in the new unit all along)
 *     relabels the other copy instead of converting it. A copy converted to lb on one device used
 *     to meet the other device's kg copy and come back as kg with lb numbers under it.
 *   - Reset. "Reset everything" stamps the empty copy with `resetAt` and with `resetIds`: the keys
 *     of every entry it wiped — workouts, routines, custom exercises, weigh-ins (day and entry
 *     time), gym cards, equipment profiles, favourites, notes, bar weights and the stamped
 *     settings maps — of this device's copy and of the server's (resetIdsOf). A copy that has not
 *     seen that reset (an older or no `resetAt`) loses exactly those entries and keeps everything
 *     else, whatever its dates say: a CSV or Apple Health import of old sessions, a device whose
 *     clock runs behind, an entry with no date at all (sinceReset). Only a reset stamped before
 *     `resetIds` existed falls back to judging by time. The reset copy's settings and plan win
 *     whatever the `_ts`. `resetAt` only ever moves forward: the merge keeps the later one (with
 *     its ids; the union of both for the same reset; with `prefer`, the preferred side's), and so do a replace in
 *     the store and the server's PUT — a restored backup that carried no stamp would otherwise be
 *     taken for a copy older than the reset and wiped again. Before, a device with an unsent
 *     change got the 409, merged, and its union brought the whole wiped profile back. Not with
 *     `prefer`: a sign-in adds what a device logged signed out, which is not a copy of this
 *     account's history.
 *
 * After all of these, removals: an entry either copy records in `deleted` (stampDeletions) as
 * removed after it was last edited is left out, whatever the other copy still holds. With
 * `prefer` the reset stamp and the removals are the preferred side's only. Without it a
 * device that came back online after any time away brought back every workout, routine, custom
 * exercise, weigh-in or favourite the other device had removed meanwhile.
 */
import { beatsWeight } from './exercises.ts'
import { bestWeightForEntry } from './history.ts'
import { convertStateUnit, convertBodyWeight } from './units.ts'
import { sanitizeAccent } from './accent.ts'
import { readDayNote as readNote } from './day-notes.ts'
import { mergeDay, dailyModeOf, settleAll, type WeighInDay, type WeighInState } from './weigh-ins.ts'
import { applyExerciseMerges } from './exercise-merge.ts'

import type { Entry, State } from './model.ts'
import { DAY_MS } from './time.ts'

/**
 * A stored record as the merge reads it: any copy, any version, so nothing is trusted to be there.
 * The fields it compares are typed as the app writes them; the rest is carried as it is.
 */
export interface Rec {
  [key: string]: unknown
  id?: string | number | null
  _ts?: number
  /** When each field was last set (stampEntry), and when each was undone (markEntryUndone). */
  _f?: Record<string, number>
  _u?: Record<string, UndoMark>
  d?: string
  start?: number
  end?: number
  t?: number
  at?: number
  w?: number
  media?: unknown
  entries?: unknown
}
/** An undo mark: [stamp before, stamp after] or, settled, [before, after, the stamp it undid]. */
type UndoMark = number[]
/** A whole copy of the profile, as loosely as Rec. */
export type Doc = Rec
type Key = (x: Rec) => unknown

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o)) as T
const list = <T = Rec>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
// The maps whose every entry carries its own edit time (mergeStampedMap). dayNotes is a day's
// note on a day off (day-notes.ts), one entry per date.
// dayPhotos is a progress photo filed under a day (lib/day-photos.js), one entry per photo.
// recoverySessions is a sauna or an ice bath (cut 2026-12-13; still merged so older data syncs cleanly), one entry per session;
// gymNotes a note pinned at one gym, journalFolders a saved journal filter (lib/journal.ts),
// activities a run or a football match (lib/activities.ts), one entry per session; bodyComp a body
// fat, lean mass, ... reading from the phone's health hub (lib/health-read.ts addBodyComp).
export const STAMPED_MAPS: string[] = [
  'balanceOverrides',
  'loadKind',
  'plateUse',
  'plates',
  'dbLoad',
  'dumbbells',
  'stackWeights',
  'exUnit',
  'liftKind',
  'dayNotes',
  'dayPhotos',
  'exMerged',
  'exHidden',
  'exHideRules',
  'exGym',
  'sessionTargets',
  'exMedia',
  'recoverySessions',
  'gymNotes',
  'journalFolders',
  'dayForm',
  'activities',
  'bodyComp'
]

/** The copy with the later `_ts`; on a tie the first argument (callers pass local first). */
export const newerOf = <T extends Rec | null | undefined>(a: T, b: T): T => ((b?._ts || 0) > (a?._ts || 0) ? b : a)

/**
 * Entries of `newer` in their order, then those of `older` whose key nothing in `newer` has.
 * Same key → `newer`'s entry. Duplicate keys within one list are dropped (first wins).
 */
export function unionById<T extends Rec = Rec>(
  newer: unknown = [],
  older: unknown = [],
  key: (x: T) => unknown = x => x?.id
): T[] {
  const seen = new Set()
  const out: T[] = []
  for (const x of [...list<T>(newer), ...list<T>(older)]) {
    const k = key(x)
    if (k == null) {
      out.push(x)
      continue
    }
    if (seen.has(k)) continue
    seen.add(k)
    out.push(x)
  }
  return out
}

/**
 * unionById for a list whose order the user set (routines): `newer`'s entries in their order, and
 * each entry only `older` has goes in right after its nearest earlier neighbour in `older` (at
 * the start when it has none there). Appending them sent a routine that one device put back
 * (Plan's Undo) to the end of the list whenever the other device's copy was the newer one.
 */
export function unionByNeighbours<T extends Rec = Rec>(
  newer: unknown = [],
  older: unknown = [],
  key: (x: T) => unknown = x => x?.id
): T[] {
  const out = unionById(newer, [], key)
  const at = new Set(out.map(key).filter(k => k != null))
  const keyless: T[] = []
  let prev: unknown = null
  for (const x of list<T>(older)) {
    const k = key(x)
    if (k == null) {
      keyless.push(x)
      continue
    }
    if (!at.has(k)) {
      const i = prev == null ? -1 : out.findIndex(y => key(y) === prev)
      out.splice(i + 1, 0, x)
      at.add(k)
    }
    prev = k
  }
  return out.concat(keyless)
}

const workoutKey = (w: Rec | null | undefined) => (w?.id != null ? w.id : `${w?.d}|${w?.start}`)

/**
 * The photos and videos of a workout both copies have: `kept`'s list as it stands (its order,
 * its refs), then every ref of `other`'s list whose hash `kept` lacks. Whole-record merging lost a
 * photo added on one device whenever the other edited that workout's note, date or length, or
 * added a photo of its own, later — the other copy's version was kept, and with it its list.
 *
 * The price is the file's known limit, one field in: with no record of what was removed, a photo
 * taken off on one device inside the conflict window comes back from the other copy that still
 * lists it — a resurrected photo is one tap to remove again, a lost one is gone. A removal the
 * other device has already pulled sticks, since neither copy lists it any more. Refs are carried
 * as they are; readers normalise and cap (workoutMediaOf). Mutates and returns `kept`.
 */
export function mergeWorkoutMedia<T extends Rec | null | undefined>(kept: T, other: Rec | null | undefined): T {
  if (!kept || typeof kept !== 'object') return kept
  const mine = list(kept.media)
  const theirs = list(other?.media)
  if (!theirs.length) return kept
  const hashOf = (m: Rec) => (m && typeof m === 'object' && typeof m.hash === 'string' ? m.hash : null)
  const seen = new Set(mine.map(hashOf).filter(Boolean))
  const extra: Rec[] = []
  for (const m of theirs) {
    const h = hashOf(m)
    if (!h || seen.has(h)) continue
    seen.add(h)
    extra.push(clone(m))
  }
  if (extra.length) kept.media = [...(Array.isArray(kept.media) ? kept.media : []), ...extra]
  return kept
}
const byDayStart = (a: Rec, b: Rec) =>
  a.d === b.d ? (a.start || 0) - (b.start || 0) : (a.d as string) < (b.d as string) ? -1 : 1

/**
 * One entry per day; where both have a day, the one edited later (`t`); sorted by day. A day with
 * several weigh-ins (`ins`, weigh-ins.ts) joins both copies' readings instead, each reading
 * as edited last, and leaves out the ones either copy removed; `mode` (S.bwDaily) picks the day's
 * value from them.
 */
export function mergeBodyweight(a: unknown = [], b: unknown = [], mode: string = 'first'): WeighInDay[] {
  const byDay = new Map<string, WeighInDay>()
  for (const e of [...list<WeighInDay>(a), ...list<WeighInDay>(b)]) {
    if (!e || e.d == null) continue
    const cur = byDay.get(e.d)
    // A weigh-in typed into ForkLift beats one read from the phone's health hub (`src`, lib/health-read.ts)
    // whichever is newer: the scale's reading is the fallback, never a correction of the user's own.
    if (!cur) byDay.set(e.d, e)
    else {
      const m = mergeDay(cur, e, mode)
      if (m) byDay.set(e.d, m)
      else byDay.delete(e.d)
    }
  }
  return [...byDay.values()].sort((x, y) => (x.d < y.d ? -1 : 1))
}

// The kept load per exercise. "The larger one wins" held while the app only ever raised it —
// but an assistance machine progresses downwards, so there the smaller number is the newer,
// harder setting and taking the larger would hand back the help the other device just dropped
// (issue #232). `beatsWeight` knows which way round each exercise runs; the date breaks a tie
// on an exercise where both sides moved in the same direction.
type ExWeights = Record<string, { w?: number; [key: string]: unknown } | undefined>
function mergeExWeights(n: ExWeights | null | undefined = {}, o: ExWeights | null | undefined = {}): ExWeights {
  const out = { ...(o || {}), ...(n || {}) }
  for (const k of Object.keys(o || {})) {
    const ok = o?.[k],
      nk = n?.[k]
    if (!(n && nk && ok)) continue
    if (beatsWeight(k, ok.w || 0, nk.w || 0)) out[k] = ok
  }
  return out
}

// The kept load of an exercise that a kept workout edit touched (see mergeStates): the best set in
// the merged history, or the editing copy's own kept load when that is better still — the other
// copy's may be the very typo the edit corrected. `sources` are the exWeights of each copy whose
// edit was kept. Nothing left to read removes the key, as the edit itself did.
interface Best {
  w: number
  d?: unknown
  [key: string]: unknown
}
function correctedExWeight(
  id: string,
  workouts: readonly Rec[],
  sources: readonly (ExWeights | null | undefined)[]
): Best | null {
  let best: Best | null = null
  const consider = (c: Best | null | undefined) => {
    if (c && c.w > 0 && (!best || beatsWeight(id, c.w, best.w))) best = c
  }
  for (const w of workouts) {
    for (const e of list<Partial<Entry>>(w?.entries)) if (e?.id === id) consider({ w: bestWeightForEntry(e), d: w.d })
  }
  // A stored weight without its `w` reads as none, as `c.w > 0` says.
  for (const src of sources) consider(src?.[id] as Best | undefined)
  return best
}

/**
 * Stamps `_ts` on a saved workout changed after it was logged — its sets edited, moved to another
 * day or time, its length or its note corrected — the edit time mergeStates needs to keep the
 * version edited last, the way stampRoutines does for a plan. Without it the copy that was newer
 * as a whole decided: a phone that logged a weigh-in after the desktop corrected a workout brought
 * the uncorrected one back on the next conflict. Mutates and returns `w`.
 */
export function stampWorkout<T>(w: T, now: number = Date.now()): T {
  if (w && typeof w === 'object') (w as Rec)._ts = now
  return w
}

const stampOf = (v: unknown): number => (v && typeof v === 'object' ? Number((v as Rec)._ts) || 0 : 0)
const isMap = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)

// ---- The Coach's history (`coach.chat`, `coach.log`, `coach.snapshots`) -----------------------
//
// `coach` is one setting to the stamps (`edited.coach`), so the copy that changed it last used to
// win it whole: a device that had sat on the Coach screen wrote one line into its older copy, and
// the other device's messages, log entries and Undo snapshots were gone (#779). These three lists
// only ever grow at the end, so they are joined instead: every entry of either copy once (by `id`,
// a snapshot by when it was taken and for which proposal), in the order they were written (`at`),
// and the newest few kept as lib/coach.js keeps them. The rest of `coach` (consent, profile,
// cadence) still comes from the copy that changed it last.
//
// An Undo takes a snapshot off the ring. Its log entry names the snapshot it used (`snap`, or for
// an older app the proposal it put back), and a snapshot so named never comes back from the copy
// that still holds it: that would offer the same Undo twice.
// The bounds of lib/coach.js (SNAPSHOT_MAX, LOG_MAX, CHAT_MAX, NAMESPACE_MAX), copied rather than
// imported: coach.js pulls in the plan code, the merge must not. sync-merge.test.js checks them.
export const COACH_CAPS: Record<'chat' | 'log' | 'snapshots', number> = { chat: 40, log: 50, snapshots: 3 }
const COACH_NAMESPACE_MAX = 256 * 1024
export const snapshotKey = (x: unknown): string | null =>
  isMap(x) ? (x.id != null ? String(x.id) : `${Number(x.at) || 0}|${x.proposalId ?? ''}`) : null
const coachKey: Record<string, (x: unknown) => string | null> = {
  chat: x => (isMap(x) && x.id != null ? String(x.id) : null),
  log: x => (isMap(x) && x.id != null ? String(x.id) : null),
  snapshots: snapshotKey
}

// `xs` then `ys`, each key once (first wins), in the order written: by `at`, and an entry without
// one where it stood after its predecessor. Keyless entries stay, from `xs` only.
function unionInTime(xs: unknown, ys: unknown, key: (x: unknown) => string | null): unknown[] {
  const seen = new Set(),
    out: { x: Rec; at: number; from: number; i: number }[] = []
  let i = 0
  for (const [from, l] of [
    [0, list(xs)],
    [1, list(ys)]
  ] as const) {
    let at = 0
    for (const x of l) {
      if (x == null) continue
      const k = key(x)
      if (Number(x?.at) > 0) at = Number(x.at)
      if (k == null) {
        if (!from) out.push({ x, at, from, i: i++ })
        continue
      }
      if (seen.has(k)) continue
      seen.add(k)
      out.push({ x, at, from, i: i++ })
    }
  }
  out.sort((a, b) => a.at - b.at || a.from - b.from || a.i - b.i)
  return out.map(e => e.x)
}

/**
 * The Coach namespace of two copies: `win`'s (the copy that changed it last), with its chat, log
 * and Undo snapshots joined with `other`'s (see above). Returns a new object, or `win` as it is
 * when either side has no namespace to join.
 */
export function mergeCoach(win: unknown, other: unknown): unknown {
  if (!isMap(win) || !isMap(other)) return win === undefined ? win : clone(win)
  const out = clone(win)
  for (const f of ['chat', 'log', 'snapshots']) {
    if (!Array.isArray(win[f]) && !Array.isArray(other[f])) continue
    out[f] = clone(unionInTime(win[f], other[f], coachKey[f] ?? (() => null)))
  }
  dropUsedSnapshots(out)
  capCoach(out)
  return out
}

// Snapshots an Undo on either side already used.
function dropUsedSnapshots(out: Rec) {
  const used = new Set(),
    byProposal: Rec[] = []
  for (const e of list(out.log)) {
    if (!isMap(e) || e.kind !== 'revert') continue
    if (e.snap != null) used.add(String(e.snap))
    else if (e.proposalId != null) byProposal.push(e)
  }
  if (!out.snapshots) return
  out.snapshots = (out.snapshots as Rec[]).filter(
    x =>
      !used.has(snapshotKey(x)) &&
      !byProposal.some(e => x?.proposalId === e.proposalId && (Number(x?.at) || 0) <= (Number(e.at) || 0))
  )
}

// Each list at its cap, then the namespace's own size guard (lib/coach.js trim), the same
// oldest-first order.
function capCoach(out: Rec) {
  for (const [f, max] of Object.entries(COACH_CAPS)) {
    const xs = out[f]
    if (Array.isArray(xs) && xs.length > max) out[f] = xs.slice(-max)
  }
  let guard = 0
  while (JSON.stringify(out).length > COACH_NAMESPACE_MAX && guard++ < 60) {
    if (list(out.chat).length > 8) (out.chat as unknown[]).shift()
    else if (list(out.snapshots).length > 1) (out.snapshots as unknown[]).shift()
    else if (list(out.log).length > 1) (out.log as unknown[]).shift()
    else break
  }
}

// ---- Entries merged field by field ----------------------------------------------------------
//
// A workout, routine, custom exercise, equipment profile or gym card edited on two devices kept
// the version edited last as a whole: a set corrected from 100 to 110 on one device was reverted
// by a note added on the other, a routine's 3 sets turned 5 lost to a rename, a custom exercise's
// photo to a rename. Each edit now records, per field, when it changed it (`_f`, stampEntry), and
// the merge takes every field from the side that changed it last (mergeEntry). A field neither
// side stamped follows the version edited last, as before.
const ENTRY_META = new Set(['id', '_ts', '_f', '_u'])
const fieldTime = (x: Rec | null | undefined, k: string): number => Number(x?._f?.[k]) || 0
const sameJSON = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y)

// ---- Undo ---------------------------------------------------------------------------------------
//
// An Undo that puts a field back exactly as it was before one change (a swipe's removal) is itself
// a change, stamped after the removal so it beats it on every device that already took the
// removal. But it also beat a change another device made to the same field before the removal
// and never saw: a set count edited offline in the routine whose exercise was swiped away and put
// back, a loop reordered offline while one routine was taken out of it and put back. The Undo
// meant "as if nothing happened", and that edit was lost.
//
// So such an Undo marks the field with what it undid: `[base, del, at]`, the field's stamp before
// the removal, the removal's stamp and the Undo's own (in an entry's `_u`, per field; in the
// copy's `undone`, per setting or plan day, as `edited` is). A merge then lets the other side's
// value win when its stamp falls strictly between `base` and `del`: a change made after the value
// the Undo put back, and before the removal it took back, which this device never saw. The value
// that wins is stamped just after the Undo, so every copy settles on it. A removal or edit seen
// after the removal (a stamp from `del` on) still loses to the Undo, as before.

// The marker of field `k` (`marks` is `_u` or `undone`) when it still describes the value stamped `at`.
const undoOf = (marks: unknown, k: string, at: number): UndoMark | null => {
  const u = isMap(marks) ? marks[k] : null
  return Array.isArray(u) && u.length === 3 && at > 0 && Number(u[2]) === at ? (u as UndoMark) : null
}
// Between two stamps of one field, `x` (marked `ux`) and `y` (marked `uy`): which side's value
// stays ('x', 'y' or '' on a tie) and the stamp it carries. See above.
// An Undo and a change made on the removal can carry the same stamp when both clocks were lifted
// from the removal's (stampChange: one past the highest stamp). The Undo wins that tie, whichever
// copy is first: a first-wins tie kept a different value on each device, for good.
function undoPick(tx: number, ux: UndoMark | null, ty: number, uy: UndoMark | null): ['x' | 'y' | '', number] {
  if (tx > ty) return ux && ty > Number(ux[0]) && ty < Number(ux[1]) ? ['y', tx + 1] : ['x', tx]
  if (ty > tx) return uy && tx > Number(uy[0]) && tx < Number(uy[1]) ? ['x', ty + 1] : ['y', ty]
  return ux && !uy ? ['x', tx] : uy && !ux ? ['y', ty] : ['', tx]
}
// `marks` brought up to date with `stamps` after a change stamped `now`: a pending marker
// (`[base, del]`, set by the Undo itself) of a field this change stamped gets `now`; one whose field
// has moved on since is dropped. Returns the markers left, or null.
function settleMarks(
  marks: unknown,
  stamps: Record<string, unknown> | null | undefined,
  now: number
): Record<string, UndoMark> | null {
  if (!isMap(marks)) return null
  const out: Record<string, UndoMark> = {}
  for (const [k, m] of Object.entries(marks)) {
    if (!Array.isArray(m)) continue
    const at = Number(stamps?.[k]) || 0
    if (m.length === 2 && at === now) out[k] = [Number(m[0]) || 0, Number(m[1]) || 0, now]
    else if (m.length === 3 && at > 0 && Number(m[2]) === at) out[k] = m as UndoMark
  }
  return Object.keys(out).length ? out : null
}

/**
 * What an Undo needs to mark what it put back (see above), taken right after the change it may
 * undo: for every stamped setting or plan day that change moved, its stamp before and after, and
 * its value before. `before` and `after` are the copies around the change.
 */
/** Per setting: [stamp before, stamp after, the value before as JSON] (undoMarks). */
export type UndoMarks = Record<string, [number, number, string]>
export function undoMarks(before: Doc | null | undefined, after: Doc | null | undefined): UndoMarks {
  const eb: Rec = isMap(before?.edited) ? before.edited : {},
    ea: Rec = isMap(after?.edited) ? after.edited : {}
  const out: UndoMarks = {}
  for (const [k, at] of Object.entries(ea)) {
    if (Number(at) === Number(eb[k] || 0)) continue
    out[k] = [Number(eb[k]) || 0, Number(at) || 0, JSON.stringify(editedValue(before, k) ?? null)]
  }
  return out
}
const editedValue = (S: Doc | null | undefined, k: string): unknown => {
  const dot = k.indexOf('.')
  if (dot < 0) return S?.[k]
  const m = S?.[k.slice(0, dot)]
  return isMap(m) ? m[k.slice(dot + 1)] : undefined
}
/**
 * In an Undo's draft `s`, after it put things back: marks every setting and plan day of `marks`
 * (undoMarks) that is now exactly what it was before the change, and that nothing changed since.
 */
export function markUndone<T extends Doc | null | undefined>(s: T, marks: unknown): T {
  if (!s || !isMap(marks)) return s
  const ed: Rec = isMap(s.edited) ? s.edited : {}
  for (const [k, [base, del, was]] of Object.entries(marks as UndoMarks)) {
    if ((Number(ed[k]) || 0) !== del || JSON.stringify(editedValue(s, k) ?? null) !== was) continue
    s.undone = { ...(isMap(s.undone) ? s.undone : {}), [k]: [base, del] }
  }
  return s
}
/**
 * The same for one field `k` of an entry `x` in an Undo's draft: `base` and `del` are the field's
 * stamps before and after the change it undid. Only when nothing changed the field since.
 */
export function markEntryUndone<T extends Rec | null | undefined>(x: T, k: string, base: unknown, del: number): T {
  if (!x || typeof x !== 'object' || !(del > 0) || fieldTime(x, k) !== del) return x
  x._u = { ...(isMap(x._u) ? x._u : {}), [k]: [Number(base) || 0, del] }
  return x
}

/**
 * Stamps `x`, the new version of an entry whose previous version is `old`, as edited at `now`:
 * its `_ts`, and in `_f` every field that differs from `old`. A new entry gets its `_ts` only.
 * Mutates and returns `x`.
 */
export function stampEntry<T extends Rec | null | undefined>(old: Rec | null | undefined, x: T, now: number): T {
  if (!x || typeof x !== 'object') return x
  x._ts = now
  if (!old || typeof old !== 'object') return x
  const f: Record<string, number> = isMap(old._f) ? { ...old._f } : {}
  for (const k of new Set([...Object.keys(old), ...Object.keys(x)])) {
    if (ENTRY_META.has(k)) continue
    if (k in old !== k in x || !sameJSON(old[k], x[k])) f[k] = now
  }
  if (Object.keys(f).length) x._f = f
  else delete x._f
  const u = settleMarks(x._u, f, now)
  if (u) x._u = u
  else delete x._u
  return x
}

// Each field's stamp, the later of the two sides'.
function fieldStamps(n: Rec, o: Rec): Record<string, number> {
  const f: Record<string, number> = { ...(isMap(o._f) ? o._f : {}) }
  for (const [k, v] of Object.entries(isMap(n._f) ? n._f : {})) if (!((Number(f[k]) || 0) > (Number(v) || 0))) f[k] = v
  return f
}

// The Undo marker that still describes the kept value of field `k`.
function keptUndo(side: 'x' | 'y' | '', n: Rec, o: Rec, k: string, at: number) {
  if (side === 'y') return undoOf(o._u, k, at)
  if (side === 'x') return undoOf(n._u, k, at)
  return undoOf(n._u, k, at) || undoOf(o._u, k, at)
}

/**
 * Two versions of one entry: the version edited last (`_ts`; `a` on a tie), with every field the
 * other side changed later (`_f`) taken from that side, removal included. Returns a new object.
 */
export function mergeEntry<T extends Rec>(a: T, b: T): T {
  const [n, o] = (Number(b?._ts) || 0) > (Number(a?._ts) || 0) ? [b, a] : [a, b]
  const out: Rec = clone(n)
  const f = fieldStamps(n, o)
  const u: Record<string, UndoMark> = {}
  let bumped = 0
  for (const k of new Set([...Object.keys(n), ...Object.keys(o), ...Object.keys(f)])) {
    if (ENTRY_META.has(k)) continue
    const tn = fieldTime(n, k),
      to = fieldTime(o, k)
    const [side, at] = undoPick(tn, undoOf(n._u, k, tn), to, undoOf(o._u, k, to))
    if (side === 'y') {
      if (k in o) out[k] = clone(o[k])
      else delete out[k]
    }
    if (at > Math.max(tn, to)) {
      f[k] = at
      bumped = Math.max(bumped, at)
    }
    const kept = keptUndo(side, n, o, k, at)
    if (kept) u[k] = clone(kept)
  }
  if (Object.keys(f).length) out._f = f
  else delete out._f
  if (Object.keys(u).length) out._u = u
  else delete out._u
  const ts = Math.max(Number(a?._ts) || 0, Number(b?._ts) || 0, bumped)
  if (ts) out._ts = ts
  return out as T
}

/**
 * A settings map whose entries carry their own edit time (`{ …, _ts }`), such as the Structural
 * Balance overrides or the plate-loading choices: every key of either side, and of a key both have, the entry set last — the
 * same rule a routine follows. Taking the newer copy's entry lost a choice made on one device
 * whenever the other had since logged a set; a plain key union brought a cleared entry back
 * from the side that still had it. So a clear is written as a stamped entry, not a delete, and
 * wins like any other edit. On a tie, or with `prefer`, the newer (preferred) side's entry stays.
 */
export function mergeStampedMap(newer: unknown, older: unknown, prefer?: unknown): Rec {
  const n: Rec = isMap(newer) ? newer : {}
  const o: Rec = isMap(older) ? older : {}
  const out = { ...o, ...n }
  if (!prefer) for (const k of Object.keys(o)) if (k in n && stampOf(o[k]) > stampOf(n[k])) out[k] = o[k]
  return out
}

interface UnitSet {
  at?: unknown
  convert?: boolean
}
const unitSetOf = (S: Doc | null | undefined): UnitSet | undefined => (isMap(S?.unitSet) ? S.unitSet : undefined)
const unitOf = (S: Doc | null | undefined): 'kg' | 'lb' => (S?.unit === 'lb' ? 'lb' : 'kg')
const unitStamp = (S: Doc | null | undefined): number => Number(unitSetOf(S)?.at) || 0

/**
 * `follow` in the unit of `lead`: converted, or only relabelled when `lead`'s last switch kept the
 * numbers (see the file's header). Returns `follow` itself when the units already agree.
 */
export function inUnitOf<T extends Doc | null | undefined>(follow: T, lead: Doc | null | undefined): T {
  const to = unitOf(lead)
  if (!follow || unitOf(follow) === to) return follow
  if (unitSetOf(lead)?.convert === false) return { ...follow, unit: to }
  // convertStateUnit reads only what a copy holds, whatever it holds.
  return convertStateUnit({ ...follow, unit: unitOf(follow) } as unknown as State, to) as unknown as T
}

/** When the entries of a copy were made — what sinceReset holds against a reset without ids. */
const workoutTime = (w: Rec | null | undefined): number => Number(w?._ts) || Number(w?.end) || Number(w?.start) || 0

// What a reset records of the entries it wiped (resetIds), by field: how an entry is named.
const bodyweightKey = (e: Rec | null | undefined) => `${e?.d}|${e?.t ?? ''}`
const RESET_LISTS: Record<string, Key> = {
  workouts: workoutKey,
  routines: x => x?.id,
  customEx: x => x?.id,
  bodyweight: bodyweightKey,
  measurements: bodyweightKey,
  gymCards: x => x?.id,
  equipProfiles: x => x?.id,
  favEx: x => x
}
const RESET_MAPS = ['exNotes', 'barWeights', 'exAliases', 'exShownName', 'programmes', ...STAMPED_MAPS]
/** An entry's name in resetIds: a workout's id (or day and start), a weigh-in's day and time, … */
export const entryKey = (field: string, x: Rec): string => String((RESET_LISTS[field] as Key)(x))
// Per field, the most names a reset keeps — far more workouts than anyone logs, and a bound on
// the document all the same. Past it the oldest names go first.
export const RESET_ID_MAX = 20000
const capIds = (xs: string[]) => (xs.length > RESET_ID_MAX ? xs.slice(xs.length - RESET_ID_MAX) : xs)

/** Every field's names from `a` then `b`, each once, capped (see RESET_ID_MAX). */
export type ResetIds = Record<string, string[]>
export function mergeResetIds(
  a: Record<string, unknown> | null | undefined,
  b: Record<string, unknown> | null | undefined
): ResetIds {
  const out: ResetIds = {}
  for (const f of [...Object.keys(RESET_LISTS), ...RESET_MAPS]) {
    const xs = [...new Set([...list(a?.[f]), ...list(b?.[f])].filter(k => k != null).map(String))]
    if (xs.length) out[f] = capIds(xs)
  }
  return out
}

/** The names of every entry the given copies hold — what a reset wipes (see the file's header). */
export function resetIdsOf(...copies: (Doc | null | undefined)[]): ResetIds {
  let out: ResetIds = {}
  for (const S of copies) {
    if (!S || typeof S !== 'object') continue
    const one: Record<string, unknown[]> = {}
    for (const [f, key] of Object.entries(RESET_LISTS))
      one[f] = list(S[f])
        .filter(x => x != null)
        .map(key)
    for (const f of RESET_MAPS) one[f] = Object.keys(isMap(S[f]) ? S[f] : {})
    out = mergeResetIds(out, one)
  }
  return out
}

/**
 * What a copy that has not seen a reset still contributes after it (see the file's header): with
 * the reset's `ids`, everything but the entries it wiped; without (a reset from before ids were
 * kept), only the entries made after `at`. The kept loads are those of the workouts that remain.
 */
export function sinceReset(S: Doc, at: number, ids: Record<string, unknown> | null | undefined): Doc {
  const out = clone(S)
  if (ids && typeof ids === 'object') {
    for (const [f, key] of Object.entries(RESET_LISTS)) {
      const gone = new Set(list(ids[f]).map(String))
      const xs = S[f]
      if (Array.isArray(xs)) out[f] = clone(list(xs).filter(x => x == null || !gone.has(String(key(x)))))
    }
    for (const f of RESET_MAPS) {
      const gone = new Set(list(ids[f]).map(String))
      const m = S[f]
      if (isMap(m)) out[f] = clone(Object.fromEntries(Object.entries(m).filter(([k]) => !gone.has(k))))
    }
  } else {
    const after = (v: unknown) => (Number(v) || 0) > at
    out.workouts = list(S.workouts).filter(w => w && after(workoutTime(w)))
    out.routines = list(S.routines).filter(r => r && after(r._ts))
    out.customEx = list(S.customEx).filter(c => c && after(c._ts))
    out.bodyweight = list(S.bodyweight).filter(e => e && after(e.t))
    out.measurements = list(S.measurements).filter(e => e && after(e.t))
    // No time of their own: taken for what they were before the reset, which cleared them.
    out.equipProfiles = []
    out.gymCards = []
    out.favEx = []
    out.exNotes = {}
    out.exAliases = {}
    out.exShownName = {}
    out.programmes = {}
    out.barWeights = {}
    for (const f of STAMPED_MAPS) {
      const m = S[f]
      out[f] = Object.fromEntries(Object.entries(isMap(m) ? m : {}).filter(([, v]) => after(stampOf(v))))
    }
  }
  const ex: Record<string, Best> = {}
  for (const w of list(out.workouts)) {
    for (const e of list<Partial<Entry>>(w.entries)) {
      if (e?.id == null) continue
      const wt = bestWeightForEntry(e)
      const had = ex[e.id]
      if (wt > 0 && (!had || beatsWeight(e.id, wt, had.w))) ex[e.id] = { w: wt, d: w.d }
    }
  }
  out.exWeights = ex
  // The Coach's history is joined, not replaced (mergeCoach), so what this copy said to the Coach
  // before the reset goes here: only lines, log entries and snapshots from after it stay.
  const coach = out.coach
  if (isMap(coach)) {
    for (const f of ['chat', 'log', 'snapshots']) {
      if (Array.isArray(coach[f])) coach[f] = list(coach[f]).filter(x => (Number(x?.at) || 0) > at)
    }
  }
  // The reset copy's settings, plan and unit win whatever this copy's own stamps say (the file's
  // header): stamps from before the reset would otherwise outrank the fresh profile's defaults,
  // a unit switch made long ago would bring the old unit back over the reset's.
  delete out.edited
  delete out.undone
  delete out.unitSet
  return out
}

// ---- Deletions (`deleted`) ------------------------------------------------------------------
//
//   S.deleted = { workouts: { <key>: at }, routines: {…}, customEx, bodyweight, gymCards,
//                 equipProfiles, favEx }
//
// A positive `at` is when the entry was removed on some device; a negative one (-at) is when it
// was added back after such a removal (a favourite starred again). The store writes them on every
// change (stampDeletions, useStore update) and the merge honours them (applyDeletions): a removal
// beats any copy of the entry edited before it, so a device that was offline for a week no longer
// brings back the workout, routine or custom exercise deleted meanwhile. An edit made after the
// removal (the entry's own `_ts`, a weigh-in's `t`) keeps it, as does an add-back stamped later.
const DEL_LISTS: Record<string, Key> = {
  workouts: workoutKey,
  routines: x => x?.id,
  customEx: x => x?.id,
  bodyweight: e => e?.d,
  measurements: e => e?.d,
  gymCards: x => x?.id,
  equipProfiles: x => x?.id,
  favEx: x => x
}
// When an entry was last edited, to hold against a removal. Entries with no time of their own
// (favourites, and cards and profiles saved before they were stamped) count as older than any
// removal.
const DEL_TIME: Record<string, (x: Rec) => number> = {
  workouts: workoutTime,
  routines: x => Number(x?._ts) || 0,
  customEx: x => Number(x?._ts) || 0,
  bodyweight: e => Number(e?.t) || 0,
  measurements: e => Number(e?.t) || 0,
  gymCards: x => Number(x?._ts) || 0,
  equipProfiles: x => Number(x?._ts) || 0
}
// Per field, the most stamps kept; past it the oldest go first.
export const DELETED_MAX = 5000
/** Removal stamps by entry key: when it went, or (negative) when it came back. */
type DelStamps = Record<string, number>
const capStamps = (m: DelStamps): DelStamps => {
  const ks = Object.keys(m)
  if (ks.length <= DELETED_MAX) return m
  ks.sort((x, y) => Math.abs(m[x] as number) - Math.abs(m[y] as number))
  for (const k of ks.slice(0, ks.length - DELETED_MAX)) delete m[k]
  return m
}

/**
 * Records in `next.deleted` every entry `prev` had and `next` no longer has, at `now`, and marks
 * as added back (`-now`) any entry `next` brought in again whose removal was on record (and any
 * favourite starred). Mutates and returns `next`; adds no `deleted` when there is nothing to record.
 */
export function stampDeletions<T extends Doc | null | undefined>(
  prev: Doc | null | undefined,
  next: T,
  now: number = Date.now()
): T {
  if (!next || typeof next !== 'object') return next
  const del: Record<string, unknown> = isMap(next.deleted) ? next.deleted : {}
  let touched = false
  for (const [f, key] of Object.entries(DEL_LISTS)) {
    const before = list(prev?.[f]),
      after = list(next[f])
    if (before === after) continue
    const have = new Set(after.filter(x => x != null).map(x => String(key(x))))
    const m = (isMap(del[f]) ? del[f] : {}) as DelStamps
    let changed = false
    const time = DEL_TIME[f] || (() => 0)
    for (const x of before) {
      if (x == null) continue
      const k = String(key(x))
      // Never stamped before the entry's own time: a removal is always after what it removed,
      // whatever this device's clock says (stampChange).
      if (!have.has(k)) {
        m[k] = Math.max(now, time(x) + 1)
        changed = true
      }
    }
    // Added back: only a key this change brought in, not every key the copy merely still holds.
    // A copy keeps an entry whose removal it has on record when that entry was edited after the
    // removal (applyDeletions); re-stamping it as added back on any unrelated change made the
    // stale copy outrank a later removal from another device, and the entry came back everywhere.
    // A favourite has no edit time of its own, so a star is always stamped: a device that never
    // saw the earlier unstar must still win against it with the star it set later.
    const had = new Set(before.filter(x => x != null).map(x => String(key(x))))
    for (const k of have) {
      if (had.has(k)) continue
      if (k in m ? (m[k] as number) > 0 : f === 'favEx') {
        m[k] = -now
        changed = true
      }
    }
    if (changed) {
      del[f] = capStamps(m)
      touched = true
    }
  }
  if (touched) next.deleted = del
  return next
}

// Whether removal record `v` replaces `cur`: the later stamp, and on a tie the add-back.
const laterDel = (v: unknown, cur: unknown) => {
  const x = Number(v) || 0,
    y = Number(cur) || 0
  return Math.abs(x) > Math.abs(y) || (Math.abs(x) === Math.abs(y) && x < y)
}
/** Both copies' records of removals: per entry, the later stamp. */
export function mergeDeletions(a: Rec | null | undefined, b: Rec | null | undefined): Record<string, DelStamps> | null {
  const out: Record<string, DelStamps> = {}
  for (const f of Object.keys(DEL_LISTS)) {
    const x = isMap(a?.[f]) ? a[f] : {},
      y = isMap(b?.[f]) ? b[f] : {}
    const m = { ...x } as DelStamps
    // On equal stamps the add-back (negative) wins, whichever copy is first: two devices whose
    // clocks were lifted from the same stamp can record an Undo and a removal at the same time,
    // and a first-wins tie kept a different record on each side (QA 2026-10-06).
    for (const [k, v] of Object.entries(y)) if (!(k in m) || laterDel(v, m[k])) m[k] = v as number
    if (Object.keys(m).length) out[f] = capStamps(m)
  }
  return Object.keys(out).length ? out : null
}

/**
 * `S` without the entries `deleted` says were removed after they were last edited. Returns the
 * removed workouts too (their kept loads need a second look). Mutates `S`.
 */
function applyDeletions(S: Doc, deleted: Record<string, unknown> | null | undefined): Rec[] {
  const gone: Rec[] = []
  if (!deleted) return gone
  for (const [f, key] of Object.entries(DEL_LISTS)) {
    const m = deleted[f]
    if (!isMap(m) || !Array.isArray(S[f])) continue
    const time = DEL_TIME[f] || (() => 0)
    S[f] = list(S[f]).filter(x => {
      if (x == null) return true
      const at = Number(m[String(key(x))]) || 0
      const drop = at > 0 && at >= time(x)
      if (drop && f === 'workouts') gone.push(x)
      return !drop
    })
  }
  return gone
}

// ---- Edit stamps (`edited`) -----------------------------------------------------------------
//
//   S.edited = { restSec: at, queue: at, rotation: at, 'week.3': at, 'dayPlan.2026-10-08': at, … }
//
// When each setting, and each day of the plan, was last changed on some device. The store writes
// them on every change (stampEdits, useStore update) and the merge takes each one from the copy
// that changed it last (applyEdits) rather than the whole lot from the copy that changed anything
// last: Wednesday set on an offline phone survives the weigh-in the desktop logged meanwhile, and
// a rotation pass refilled on the phone survives a setting flipped on the desktop. Fields with a
// merge of their own are not stamped here; a field nobody stamped follows the newer copy, as before.
const OWN_MERGE = new Set([
  '_ts',
  '_rev',
  '_wid',
  '_wids',
  '_unstamped',
  '_prior',
  'active',
  'unit',
  'unitSet',
  'resetAt',
  'resetIds',
  'deleted',
  'edited',
  'undone',
  'routineOrder',
  'workouts',
  'routines',
  'customEx',
  'equipProfiles',
  'gymCards',
  'bodyweight',
  'measurements',
  'favEx',
  'exWeights',
  'balanceOverrides',
  'loadKind',
  'plateUse',
  'plates',
  'dbLoad',
  'dumbbells',
  'stackWeights',
  'exUnit',
  'liftKind',
  'dayNotes',
  'dayPhotos',
  'exMerged',
  'exHidden',
  'exHideRules',
  'exGym',
  'sessionTargets',
  'exMedia',
  'recoverySessions',
  'gymNotes',
  'journalFolders',
  'dayForm',
  'activities',
  'bodyComp'
])
// Stamped per key instead of whole: one day of the plan, one exercise's note or bar, one programme
// (programmes.ts; the running one, `programme`, is a plain setting).
// `modules` (modules.ts): one switch per feature area, so Body off on the phone and Seasonal off
// on the laptop both hold.
// bandEx (bands.ts): which exercises use bands, per exercise like exNotes.
const PER_KEY = new Set([
  'week',
  'dayPlan',
  'exNotes',
  'barWeights',
  'exAliases',
  'exShownName',
  'programmes',
  'modules',
  'bandEx'
])
// The order of the routines, as the list shows them, is a choice of its own (`edited.routineOrder`):
// a reorder on one device was lost to the other's whole copy whenever that one was newer.
export const ORDER_KEY = 'routineOrder'
// Whether two lists hold the routines both have in a different order (added or removed ones aside).
export function orderMoved(a: unknown, b: unknown): boolean {
  const ida = list(a)
      .map(r => r?.id)
      .filter(id => id != null),
    idb = list(b)
      .map(r => r?.id)
      .filter(id => id != null)
  const inA = new Set(ida),
    inB = new Set(idb)
  return JSON.stringify(ida.filter(id => inB.has(id))) !== JSON.stringify(idb.filter(id => inA.has(id)))
}
// A per-key stamp of a key neither copy holds any more is dropped after this long.
const EDIT_KEEP_MS = 180 * DAY_MS
const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y)

/**
 * Stamps in `next.edited` every field (and every day of the plan, note, bar weight) that differs
 * from `prev`, at `now`. Mutates and returns `next`.
 */
// Every setting, and every key of a per-key map, that differs between the two copies gets `now`
// in `ed`. True when one did.
function stampSettings(prev: Doc | null | undefined, next: Doc, ed: Record<string, number>, now: number) {
  let touched = false
  for (const k of new Set([...Object.keys(prev || {}), ...Object.keys(next)])) {
    if (OWN_MERGE.has(k)) continue
    const p = prev?.[k],
      n = next[k]
    if (PER_KEY.has(k)) {
      if (p !== n && stampKeys(k, p, n, ed, now)) touched = true
    } else if (p !== n && !same(p, n)) {
      ed[k] = now
      touched = true
    }
  }
  return touched
}

function stampKeys(k: string, p: unknown, n: unknown, ed: Record<string, number>, now: number) {
  const pm: Rec = isMap(p) ? p : {},
    nm: Rec = isMap(n) ? n : {}
  let touched = false
  for (const s of new Set([...Object.keys(pm), ...Object.keys(nm)])) {
    if (s in pm !== s in nm || !same(pm[s], nm[s])) {
      ed[`${k}.${s}`] = now
      touched = true
    }
  }
  return touched
}

// The stamp of a map key that is gone, once it is old enough that no copy still needs it.
function dropOldKeyStamps(next: Doc, ed: Record<string, number>, now: number) {
  for (const [k, at] of Object.entries(ed)) {
    const dot = k.indexOf('.')
    if (dot < 0 || now - at < EDIT_KEEP_MS) continue
    const m = next[k.slice(0, dot)]
    if (!isMap(m) || !(k.slice(dot + 1) in m)) delete ed[k]
  }
}

export function stampEdits<T extends Doc | null | undefined>(
  prev: Doc | null | undefined,
  next: T,
  now: number = Date.now()
): T {
  if (!next || typeof next !== 'object') return next
  const ed = (isMap(next.edited) ? next.edited : {}) as Record<string, number>
  let touched = stampSettings(prev, next, ed, now)
  if (prev && prev.routines !== next.routines && orderMoved(prev.routines, next.routines)) {
    ed[ORDER_KEY] = now
    touched = true
  }
  // An own accent colour is one choice made in two fields: picking a new colour while the own
  // colour is already on changes only accentCustom, and a preset picked earlier on another device
  // then kept `accent` and won (QA 2026-10-06). Either one changed to an own colour stamps both.
  if (touched && next.accent === 'custom' && (ed.accent === now || ed.accentCustom === now)) {
    ed.accent = now
    ed.accentCustom = now
  }
  if (touched) {
    dropOldKeyStamps(next, ed, now)
    next.edited = ed
  }
  // An Undo's markers (see "Undo" above): completed with this change's stamp, or dropped once
  // their setting moved on.
  if ('undone' in next) {
    const u = settleMarks(next.undone, ed, now)
    if (u) next.undone = u
    else delete next.undone
  }
  return next
}

/** Both copies' edit stamps: per key, the later one. */
export function mergeEdits(a: unknown, b: unknown): Rec | null {
  const x: Rec = isMap(a) ? a : {},
    y: Rec = isMap(b) ? b : {}
  const out = { ...x }
  for (const [k, v] of Object.entries(y)) if (!((Number(out[k]) || 0) >= (Number(v) || 0))) out[k] = v
  return Object.keys(out).length ? out : null
}

/**
 * Into `out` (a merge built from `n`, the newer copy), every stamped field and plan day from the
 * copy that changed it last, removal included. A tie (but one an Undo wins, undoPick) or a field
 * nobody stamped stays as it is.
 */
function applyEdits(out: Doc, n: Doc, o: Doc): Record<string, number> {
  const en: Rec = isMap(n.edited) ? n.edited : {},
    eo: Rec = isMap(o.edited) ? o.edited : {}
  const bumps: Record<string, number> = {}
  for (const k of new Set([...Object.keys(en), ...Object.keys(eo)])) {
    const tn = Number(en[k]) || 0,
      to = Number(eo[k]) || 0
    const un = undoOf(n.undone, k, tn),
      uo = undoOf(o.undone, k, to)
    if (tn === to && !un === !uo) continue
    // An Undo's marker can hand the field to the side whose stamp is older (see "Undo" above).
    const [side, at] = undoPick(tn, un, to, uo)
    if (at > Math.max(tn, to)) bumps[k] = at
    const src = side === 'y' ? o : n
    const dot = k.indexOf('.')
    if (dot < 0) {
      if (OWN_MERGE.has(k) || PER_KEY.has(k)) continue
      if (k in src) out[k] = clone(src[k])
      else delete out[k]
      continue
    }
    const f = k.slice(0, dot),
      s = k.slice(dot + 1)
    if (!PER_KEY.has(f)) continue
    const sf = src[f],
      of = out[f]
    const from: Rec = isMap(sf) ? sf : {}
    const into: Rec = isMap(of) ? of : (out[f] = {})
    if (s in from) into[s] = clone(from[s])
    else delete into[s]
  }
  return bumps
}

type Prefer = 'a' | 'b' | null | undefined
/** The two copies of a merge as they stand after a reset and a unit change were settled. */
interface Sides {
  a: Doc
  b: Doc
  side: 'a' | 'b'
  resetAt: number
  resetIds: unknown
}

// A reset seen by one copy only: the other keeps what was made after it, and the reset copy
// decides the rest (the file's header).
function settleReset(a0: Doc, b0: Doc, prefer: Prefer): Sides {
  let a: Doc = a0,
    b: Doc = b0
  let side: 'a' | 'b' = prefer === 'a' || prefer === 'b' ? prefer : newerOf(a, b) === a ? 'a' : 'b'
  const ra = Number(a.resetAt) || 0,
    rb = Number(b.resetAt) || 0
  if (!prefer) {
    if (ra > rb) {
      b = sinceReset(b, ra, a.resetIds as Rec | null | undefined)
      side = 'a'
    } else if (rb > ra) {
      a = sinceReset(a, rb, b.resetIds as Rec | null | undefined)
      side = 'b'
    }
  }
  // The reset stamp only moves forward, with the names it wiped. With `prefer` it is the
  // preferred side's: a reset made on a guest copy, or on a phone in local mode, wiped that copy,
  // not the account it signs in to — carried over, it made every other device of the account drop
  // its unsent settings and plan as if the account had been reset (a backup import keeps the
  // stamp of the copy it replaces on its own, keepReset).
  const resetAt = prefer ? (prefer === 'a' ? ra : rb) : Math.max(ra, rb)
  return { a, b, side, resetAt, resetIds: mergedResetIds(a0, b0, ra, rb, prefer) }
}

function mergedResetIds(a0: Doc, b0: Doc, ra: number, rb: number, prefer: Prefer) {
  if (prefer) return (prefer === 'a' ? a0 : b0).resetIds || null
  if (ra !== rb) return (ra > rb ? a0 : b0).resetIds || null
  return a0.resetIds || b0.resetIds
    ? mergeResetIds(a0.resetIds as Rec | null | undefined, b0.resetIds as Rec | null | undefined)
    : null
}

// One unit before anything is compared: the copy that chose its unit last leads. Null when both
// already had the same unit.
function settleUnit(s: Sides, prefer: Prefer): Doc | null {
  const { a, b } = s
  if (unitOf(a) === unitOf(b)) return null
  const lead = prefer || unitStamp(a) === unitStamp(b) ? (s.side === 'a' ? a : b) : unitStamp(a) > unitStamp(b) ? a : b
  if (lead === a) s.b = inUnitOf(b, a)
  else s.a = inUnitOf(a, b)
  return lead
}

/** Per exercise, the kept loads (exWeights) of the copies whose edits of its sets went through. */
type EditedBy = Map<string, Set<unknown>>

function noteEditedBy(editedBy: EditedBy, entries: unknown[], sources: unknown[]) {
  for (const e of entries as (Doc | null | undefined)[]) {
    if (e?.id == null) continue
    const id = e.id as string
    if (!editedBy.has(id)) editedBy.set(id, new Set())
    for (const src of sources) editedBy.get(id)?.add(src)
  }
}

// A workout edited after it was logged keeps the version edited last, whichever copy is newer
// as a whole — the same rule as a routine's. Field by field (mergeEntry): the sets from the side
// that edited them last, the note from the side that edited it last. `editedBy` notes, per
// exercise, the copies whose edit of its sets was kept, for the kept loads.
function mergeEditedWorkouts(out: Doc, n: Doc, o: Doc, editedBy: EditedBy) {
  const mine = new Set(list(n.workouts).map(workoutKey))
  const other = new Map(list(o.workouts).map(w => [workoutKey(w), w]))
  out.workouts = list(out.workouts).map(w => {
    const key = workoutKey(w)
    const alt = mine.has(key) ? other.get(key) : null
    if (!alt) return w
    const kept = mergeEntry(w, alt)
    const [last, first, byLast, byFirst] = (alt._ts || 0) > (w._ts || 0) ? [alt, w, o, n] : [w, alt, n, o]
    if ((last._ts || 0) !== (first._ts || 0) && JSON.stringify(last.entries) !== JSON.stringify(first.entries)) {
      const by = JSON.stringify(kept.entries) === JSON.stringify(first.entries) ? byFirst : byLast
      noteEditedBy(editedBy, [...list(kept.entries), ...list(w.entries), ...list(alt.entries)], [by.exWeights])
    }
    return kept
  })
}

// Of a workout both copies have, the kept version's media list gains the other's extras — with
// `prefer` too: signing in must not drop a photo added while signed out any more than a
// conflict may.
function mergeAllWorkoutMedia(out: Doc, n: Doc, o: Doc) {
  const nBy = new Map(list(n.workouts).map(w => [workoutKey(w), w]))
  const oBy = new Map(list(o.workouts).map(w => [workoutKey(w), w]))
  for (const w of list(out.workouts)) {
    const key = workoutKey(w)
    const x = nBy.get(key),
      y = oBy.get(key)
    if (x && y) {
      mergeWorkoutMedia(w, x)
      mergeWorkoutMedia(w, y)
    }
  }
}

const ENTRY_LISTS = ['routines', 'customEx', 'equipProfiles', 'gymCards']

// The routines, custom exercises, equipment profiles and gym cards of both copies.
function mergeEntryLists(out: Doc, n: Doc, o: Doc, prefer: Prefer) {
  for (const f of ENTRY_LISTS) {
    if (list(n[f]).length || list(o[f]).length)
      out[f] = (f === 'routines' ? unionByNeighbours : unionById)(n[f], o[f]).map(clone)
  }
  if (prefer) return
  // The routines in the order chosen last (`edited.routineOrder`), the newer copy's without a
  // stamp to tell; one only the other copy has still goes next to its neighbour there. Each entry
  // is still the newer copy's version here, merged with the other's below.
  const editedOf = (S: Doc): Rec | undefined => (isMap(S.edited) ? S.edited : undefined)
  if (out.routines && (Number(editedOf(o)?.[ORDER_KEY]) || 0) > (Number(editedOf(n)?.[ORDER_KEY]) || 0)) {
    const mine = new Map(
      list(n.routines)
        .filter(r => r?.id != null)
        .map(r => [r.id, r])
    )
    out.routines = unionByNeighbours(o.routines, n.routines).map(r =>
      clone(r?.id != null && mine.has(r.id) ? mine.get(r.id) : r)
    )
  }
  // A routine edited on both sides keeps the version edited last. Taking the newer copy's
  // version dropped a plan edit made on one device whenever the other had since logged a set or
  // flipped a setting — its whole copy was newer, its version of that routine was not. `prefer`
  // (sign-in) keeps the preferred side's plan as it is.
  // Field by field (mergeEntry): a routine's sets changed on one device and its name on the other
  // are both kept. The same for a custom exercise (a photo added on one device survives a rename
  // on the other), an equipment profile and a gym card.
  for (const f of ENTRY_LISTS) {
    if (!out[f]) continue
    const other = new Map(
      list(o[f])
        .filter(x => x?.id != null)
        .map(x => [x.id, x])
    )
    out[f] = list(out[f]).map(x => {
      const alt = x?.id != null && other.get(x.id)
      return alt ? mergeEntry(x, alt) : x
    })
  }
}

function mergeBody(out: Doc, n: Doc, o: Doc) {
  out.bodyweight = mergeBodyweight(n.bodyweight, o.bodyweight, dailyModeOf(out as WeighInState)).map(clone)
  // A day's body measurements are one check-in, kept and merged the way a weigh-in is.
  if (list(n.measurements).length || list(o.measurements).length)
    out.measurements = mergeBodyweight(n.measurements, o.measurements).map(clone)
  if (list(n.favEx).length || list(o.favEx).length) out.favEx = [...new Set([...list(n.favEx), ...list(o.favEx)])]
}

// What either device removed stays removed (the `deleted` section above). A workout taken out
// this way leaves its exercises' kept loads to be read again, as an edit of it would: from the
// merged history and from the deleting copy's own, which already let go of what it held.
// With `prefer` only the preferred side's removals count: a guest's are about the guest's own
// entries, and keyed by day (weigh-ins) or exercise (favourites) they also named the account's
// weigh-in of that day and its favourite, which the guest never had.
function mergeRemovals(out: Doc, { a, b }: Sides, n: Doc, o: Doc, prefer: Prefer, editedBy: EditedBy) {
  const deleted = prefer
    ? mergeDeletions((prefer === 'a' ? a.deleted : b.deleted) as Rec, null)
    : mergeDeletions(a.deleted as Rec, b.deleted as Rec)
  for (const w of applyDeletions(out, deleted)) {
    const k = String(workoutKey(w))
    const by = [n, o]
      .filter(S => Number((S.deleted as Record<string, Rec | undefined> | undefined)?.workouts?.[k]) > 0)
      .map(S => S.exWeights)
    noteEditedBy(editedBy, list(w.entries), by)
  }
  return deleted
}

function mergeLoads(out: Doc, n: Doc, o: Doc, editedBy: EditedBy) {
  const exWeights = clone(mergeExWeights(n.exWeights as ExWeights, o.exWeights as ExWeights))
  out.exWeights = exWeights
  for (const [id, sources] of editedBy) {
    const kept = correctedExWeight(id, list(out.workouts), [...sources] as ExWeights[])
    if (kept) exWeights[id] = clone(kept)
    else delete exWeights[id]
  }
}

function mergeMaps(out: Doc, n: Doc, o: Doc, prefer: Prefer) {
  for (const f of ['exNotes', 'barWeights', 'exAliases', 'exShownName', 'programmes', 'modules']) {
    if (n[f] || o[f]) out[f] = clone({ ...((o[f] || {}) as Rec), ...((n[f] || {}) as Rec) })
  }
  // The plate-loading choices (plates.ts) are stamped the same way: an exercise's loading and
  // a unit's plate inventory are each one choice, made on one device, that a later set logged on
  // the other must not undo.
  for (const f of STAMPED_MAPS) {
    if (n[f] || o[f]) out[f] = clone(mergeStampedMap(n[f], o[f], prefer))
  }
}

// Each stamped setting and plan day from the copy that changed it last (the `edited` section
// above). Only without `prefer`: sign-in keeps the preferred side's, stamps and all.
function mergeStamped(out: Doc, n: Doc, o: Doc) {
  const bumps = applyEdits(out, n, o)
  const edited = mergeEdits(n.edited, o.edited)
  if (edited) {
    Object.assign(edited, bumps)
    out.edited = edited
  } else delete out.edited
  // An Undo's markers that still describe the merged stamp of their setting.
  const undone: Record<string, UndoMark> = {}
  for (const k of new Set([
    ...Object.keys(isMap(n.undone) ? n.undone : {}),
    ...Object.keys(isMap(o.undone) ? o.undone : {})
  ])) {
    const at = Number(edited?.[k]) || 0
    const m = undoOf(n.undone, k, at) || undoOf(o.undone, k, at)
    if (m && !(k in bumps)) undone[k] = clone(m)
  }
  if (Object.keys(undone).length) out.undone = undone
  else delete out.undone
  // The Coach's conversation, log and Undo snapshots from both copies (mergeCoach), whichever
  // changed `coach` last.
  if (isMap(out.coach)) {
    const other = sameJSON(out.coach, n.coach) ? o.coach : n.coach
    if (isMap(other)) out.coach = mergeCoach(out.coach, other)
  }
}

// The merged copy's bookkeeping, and the clean-ups every copy gets.
function finishMerge(out: Doc, { a, b, resetAt, resetIds }: Sides, deleted: unknown) {
  if (deleted) out.deleted = deleted
  else delete out.deleted
  out._ts = Math.max(a._ts || 0, b._ts || 0)
  // Whatever a copy holds: the three below read it loosely and fix it up in place.
  if (resetAt) out.resetAt = resetAt
  if (resetIds) out.resetIds = resetIds
  else delete out.resetIds
  delete out._rev
  delete out._wid
  delete out._wids
  delete out._unstamped // the old server's own notes, never a client's
  delete out._prior
  // The accent fields end up in CSS: whatever either copy brought, only a clean value goes on.
  sanitizeAccent(out)
  // The day's value of a day with several weigh-ins follows the daily-value setting as merged.
  settleAll(out as WeighInState)
  // An exercise merged into another on either copy (#656, exercise-merge.ts exMerged): what
  // the other copy still logged against it moves over too.
  applyExerciseMerges(out)
}

// `prefer` names the side whose settings, plan and per-exercise config win regardless of `_ts`:
// on sign-in the server's profile is the truth and the device only contributes the entries it
// logged while signed out. Without it the newer copy decides, as for a conflict between devices.
export function mergeStates<T extends Doc | null | undefined>(
  a0: T,
  b0: T,
  { prefer }: { prefer?: 'a' | 'b' | null } = {}
): T {
  if (!a0) return b0 ? clone(b0) : b0
  if (!b0) return clone(a0)
  const sides = settleReset(a0, b0, prefer)
  const lead = settleUnit(sides, prefer)
  const { a, b } = sides
  const n = sides.side === 'a' ? a : b
  const o = n === a ? b : a
  const out = clone(n)
  // The unit is the lead's by now; so is the record of choosing it.
  const unitBy = lead || (unitStamp(a) >= unitStamp(b) ? a : b)
  if (unitBy.unitSet) out.unitSet = clone(unitBy.unitSet)
  out.workouts = unionById(n.workouts, o.workouts, workoutKey).map(clone)
  const editedBy: EditedBy = new Map()
  // `prefer` (sign-in) keeps the preferred side's version of a workout as it is.
  if (!prefer) mergeEditedWorkouts(out, n, o, editedBy)
  mergeAllWorkoutMedia(out, n, o)
  list(out.workouts).sort(byDayStart)
  mergeEntryLists(out, n, o, prefer)
  mergeBody(out, n, o)
  const deleted = mergeRemovals(out, sides, n, o, prefer, editedBy)
  mergeLoads(out, n, o, editedBy)
  mergeMaps(out, n, o, prefer)
  if (!prefer) mergeStamped(out, n, o)
  finishMerge(out, sides, deleted)
  return out as T
}

/**
 * `next` replacing `cur` wholesale (a backup import, a reset) never takes the reset stamp back:
 * the later `resetAt` stays, with its names — a restored backup that carried none would otherwise
 * be taken, on every device that saw the reset, for a copy from before it and wiped again.
 * Mutates and returns `next`.
 */
export function keepReset<T extends Doc | null | undefined>(cur: Doc | null | undefined, next: T): T {
  if (!next || typeof next !== 'object') return next
  const rc = Number(cur?.resetAt) || 0,
    rn = Number(next.resetAt) || 0
  if (rc > rn) {
    next.resetAt = cur?.resetAt
    if (cur?.resetIds) next.resetIds = clone(cur.resetIds)
    else delete next.resetIds
  } else if (rc && rc === rn && (cur?.resetIds || next.resetIds)) {
    next.resetIds = mergeResetIds(cur?.resetIds as Rec | undefined, next.resetIds as Rec | undefined)
  }
  return next
}

// ---- A restored backup ------------------------------------------------------------------------
//
// A backup brought back over the profile (Settings, Import) is a deliberate add-back: the main way
// to undo a mistake. Its entries are older than any removal recorded since it was made, so the
// merge used to delete them again (the removal record outlived the restore), at once with "Merge
// them in" and on the next conflict of any other device with "Replace". And a device with an older
// unsent setting change won over the restored settings, which carried no stamp. So a restore marks
// every entry it holds whose removal is on record (here or in `others`) as added back at `now`,
// stamps its settings, plan days and plans as changed at `now`, and keeps the record of removals.

/** Stamps `next`, a restored backup, as described above. Mutates and returns `next`. */
// Every entry the backup holds whose removal is on record (here or in `others`): added back at `now`.
function restoreRemoved(next: Doc, others: readonly (Doc | null | undefined)[], now: number) {
  let del = mergeDeletions(next.deleted as Rec | undefined, null)
  for (const o of others) del = mergeDeletions(del, o?.deleted as Rec | undefined)
  del = del || {}
  for (const [f, key] of Object.entries(DEL_LISTS)) {
    const m = del[f]
    if (!isMap(m)) continue
    for (const x of list(next[f])) {
      if (x == null) continue
      const k = String(key(x))
      if (Number(m[k]) > 0) m[k] = -now
    }
  }
  if (Object.keys(del).length) next.deleted = del
  else delete next.deleted
}

export function stampRestore<T extends Doc | null | undefined>(
  next: T,
  others: readonly (Doc | null | undefined)[] = [],
  now: number = Date.now()
): T {
  if (!next || typeof next !== 'object') return next
  restoreRemoved(next, others, now)
  const ed: Rec = isMap(next.edited) ? { ...next.edited } : {}
  for (const k of Object.keys(next)) if (!OWN_MERGE.has(k) && !PER_KEY.has(k)) ed[k] = now
  for (const f of PER_KEY) {
    for (const S of [next, ...others]) {
      const m = S?.[f]
      for (const s of Object.keys(isMap(m) ? m : {})) ed[`${f}.${s}`] = now
    }
  }
  ed[ORDER_KEY] = now
  next.edited = ed
  for (const f of ['routines', 'customEx']) for (const x of list(next[f])) if (x && typeof x === 'object') x._ts = now
  return next
}

/**
 * A backup that replaces the profile ("Replace anyway", or an import with nothing to ask about) is
 * stamped like a reset of what it replaced, on top of stampRestore: every entry this device or the
 * server held that the backup lacks is recorded as removed at `now`, and every field of an entry
 * the backup holds in another version is stamped at `now`, and so is a stamped settings entry
 * (balance, loading, plates) it sets differently. A device that still had an unsent change from
 * before the replace used to bring the replaced workouts back with its merge, and its older edit
 * of an entry won over the backup's version. A change made after the replace (a later stamp) still
 * wins, and an entry only that device knew of is not named, so it stays. `others` are the copies
 * the replace knew: this device's and the server's. Mutates and returns `next`.
 */
export function stampReplace<T extends Doc | null | undefined>(
  next: T,
  others: readonly (Doc | null | undefined)[] = [],
  now: number = Date.now()
): T {
  if (!next || typeof next !== 'object') return next
  const known: Rec = {}
  for (const f of Object.keys(DEL_LISTS)) known[f] = others.flatMap(o => list(o?.[f])).filter(x => x != null)
  stampDeletions(known, next, now)
  for (const f of ['workouts', 'routines', 'customEx', 'equipProfiles', 'gymCards']) {
    const versions = versionsById(others, f)
    for (const x of list(next[f]))
      if (x && typeof x === 'object' && x.id != null && versions.has(x.id))
        stampReplacedEntry(x, versions.get(x.id) ?? [], now)
  }
  for (const f of STAMPED_MAPS) stampReplacedMap(next[f], others, f, now)
  return next
}

// Every version the other copies hold of each entry of list `f`, by id.
function versionsById(others: readonly (Doc | null | undefined)[], f: string) {
  const versions = new Map<unknown, Rec[]>()
  for (const o of others)
    for (const x of list(o?.[f]))
      if (x && typeof x === 'object' && x.id != null) versions.set(x.id, [...(versions.get(x.id) || []), x])
  return versions
}

// An entry the replace changed from what another copy holds: every field that differs takes `now`.
function stampReplacedEntry(x: Rec, versions: Rec[], now: number) {
  const fields: Record<string, number> = isMap(x._f) ? { ...x._f } : {}
  let moved = false
  for (const old of versions) {
    for (const k of new Set([...Object.keys(old), ...Object.keys(x)])) {
      if (ENTRY_META.has(k)) continue
      if (k in old !== k in x || !sameJSON(old[k], x[k])) {
        fields[k] = now
        moved = true
      }
    }
  }
  if (!moved) return
  x._f = fields
  delete x._u
  x._ts = Math.max(Number(x._ts) || 0, now)
}

// A stamped map's entry that differs from another copy's: stamped `now`.
function stampReplacedMap(m: unknown, others: readonly (Doc | null | undefined)[], f: string, now: number) {
  if (!isMap(m)) return
  const differs = (k: string, v: Rec) =>
    others.some(o => {
      const om = o?.[f]
      return isMap(om) && k in om && !sameJSON({ ...(om[k] as Rec), _ts: 0 }, { ...v, _ts: 0 })
    })
  for (const [k, v] of Object.entries(m)) if (isMap(v) && differs(k, v)) v._ts = Math.max(stampOf(v), now)
}

// ---- One causal time per change ---------------------------------------------------------------
//
// Every stamp above is a wall-clock time, compared between devices. A phone whose clock runs
// behind stamped its later change before the change it had already seen, and lost to it on the
// next merge: its setting, its routine edit, its delete reverted, silently, on every device. So a
// change is stamped after every stamp the copy it was made on carries (stampChange): a change
// made after seeing another always wins over it, whatever either clock says. Only changes neither
// device had seen are still ordered by their clocks.

/** The latest stamp a copy carries: its `_ts`, every setting, removal and entry stamp. */
export function highestStamp(S: Doc | null | undefined): number {
  let m = 0
  const see = (v: unknown) => {
    const n = Math.abs(Number(v) || 0)
    if (n > m) m = n
  }
  if (!S || typeof S !== 'object') return 0
  see(S._ts)
  see(unitSetOf(S)?.at)
  see(S.resetAt)
  if (isMap(S.edited)) for (const v of Object.values(S.edited)) see(v)
  if (isMap(S.deleted)) for (const f of Object.values(S.deleted)) if (isMap(f)) for (const v of Object.values(f)) see(v)
  entryStamps(S, see)
  return m
}

// The stamps of the entries, the stamped maps and the weigh-ins, each given to `see`.
function entryStamps(S: Doc, see: (v: unknown) => void) {
  for (const f of ['workouts', 'routines', 'customEx', 'equipProfiles', 'gymCards']) {
    for (const x of list(S[f])) {
      if (!x || typeof x !== 'object') continue
      see(x._ts)
      if (isMap(x._f)) for (const v of Object.values(x._f)) see(v)
    }
  }
  for (const f of STAMPED_MAPS) {
    const sm = S[f]
    if (isMap(sm)) for (const v of Object.values(sm)) see(stampOf(v))
  }
  for (const e of [...list(S.bodyweight), ...list(S.measurements)]) if (e && typeof e === 'object') see(e.t)
}

// Each workout the change edited takes its time, field by field (stampEntry).
function stampEditedWorkouts(prev: Doc | null | undefined, next: Doc, now: number) {
  const before = new Map(
    list(prev?.workouts)
      .filter(w => w && w.id != null)
      .map(w => [w.id, w])
  )
  for (const w of list(next.workouts)) {
    if (!w || typeof w !== 'object' || w.id == null || w._ts == null) continue
    const old = before.get(w.id)
    if (!old || w._ts === old._ts) continue
    // A save that changed nothing is not an edit: it keeps the stamp it had. Re-stamped, the
    // untouched copy outlived a removal made in between on another device and came back with
    // whatever field another copy had changed before that removal, but only when those two met
    // first (sync-merge.property.test.js: three copies, one deleting).
    if (sameEntry(old, w)) {
      if (old._ts == null) delete w._ts
      else w._ts = old._ts
      continue
    }
    stampEntry(old, w, now)
  }
}

// Settings maps whose entries carry their own stamp (mergeStampedMap): an entry the change
// re-stamped takes the change's time.
function stampMapEntries(prev: Doc | null | undefined, next: Doc, now: number) {
  for (const f of STAMPED_MAPS) {
    const pf = prev?.[f],
      nf = next[f]
    const p: Rec = isMap(pf) ? pf : {},
      n = isMap(nf) ? nf : null
    if (!n) continue
    for (const [k, v] of Object.entries(n)) if (isMap(v) && v._ts != null && stampOf(v) !== stampOf(p[k])) v._ts = now
  }
}

// A weigh-in the change logged or corrected (its `t` moved): the newer entry of a day wins the
// merge (mergeBodyweight), so it takes the change's time like any other stamp. One whose weight
// only a unit switch converted keeps its own.
function stampWeighIns(prev: Doc | null | undefined, next: Doc, f: string, now: number) {
  const had = list(prev?.[f]).filter(e => e && e.d != null)
  const before = new Map(had.map(e => [e.d, e]))
  // Two devices may each have left one for a day: neither is edited by what happens to the other.
  const same = new Set(had.map(e => `${e.d}|${e.t}`))
  for (const e of list(next[f])) {
    if (!e || typeof e !== 'object' || e.d == null || e.t == null || same.has(`${e.d}|${e.t}`)) continue
    const old = before.get(e.d)
    const was = Number(e.t) || 0
    e.t = Math.max(was, now)
    if (f === 'bodyweight' && Array.isArray(e.ins) && e.t !== was) stampReadings(e, old)
  }
}

// A day with several weigh-ins (weigh-ins.ts): the readings and removals this change made take
// the same time, so the day's `t` stays the one its readings explain (an older app's edit is
// told apart by exactly that, absorbLegacyEdit).
function stampReadings(e: Rec, old: Rec | undefined) {
  const prior = new Map(
    list(old?.ins)
      .filter(r => r && r.id != null)
      .map(r => [String(r.id), r])
  )
  for (const r of list(e.ins)) {
    const p = r && prior.get(String(r.id))
    if (r && (!p || p.t !== r.t || p.w !== r.w || p.at !== r.at)) r.t = e.t
  }
  const eg = e.gone,
    og = old?.gone
  if (isMap(eg))
    for (const k of Object.keys(eg)) if (Number(eg[k]) !== Number(isMap(og) ? og[k] : undefined)) eg[k] = e.t
}

/**
 * Stamps everything the change from `prev` to `next` touched, at one time that comes after every
 * stamp `prev` carries (and `wall`, this device's clock): routines, custom exercises, workouts a
 * screen re-stamped (stampWorkout), removals, settings and plan days. Mutates `next`; returns
 * the time used, for the copy's own `_ts`.
 */
export function stampChange(
  prev: Doc | null | undefined,
  next: Doc | null | undefined,
  wall: number = Date.now()
): number {
  const now = Math.max(Number(wall) || 0, highestStamp(prev) + 1)
  if (!next || typeof next !== 'object') return now
  stampEditedWorkouts(prev, next, now)
  stampMapEntries(prev, next, now)
  for (const f of ['bodyweight', 'measurements']) stampWeighIns(prev, next, f, now)
  // A routine put back by an Undo keeps the edit time it had: what puts it back is the add-back
  // on record (stampDeletions), not an edit of it. Stamped as edited now, it was the newer version
  // to an older app's merge (v1.3.9 keeps a routine whole, by `_ts`), and a rename made there
  // offline was lost to the Undo. Only a routine removed after its last edit counts, and one that
  // never had an edit time (the seed's, a template's, one from before stamps) stays without one.
  const pd = prev?.deleted,
    pdr = isMap(pd) ? pd.routines : undefined
  const gone: Rec = isMap(pdr) ? pdr : {}
  const putBack = (r: Rec) =>
    Number(gone[r.id as string]) > 0 &&
    (!(Number(r._ts) > 0) || Number(r._ts) < Number(gone[r.id as string])) &&
    !list(prev?.routines).some(x => x?.id === r.id)
  stampRoutines(prev?.routines, next.routines, now, putBack)
  stampCustomEx(prev?.customEx, next.customEx, now)
  stampEntries(prev?.equipProfiles, next.equipProfiles, now)
  stampEntries(prev?.gymCards, next.gymCards, now)
  stampDeletions(prev, next, now)
  stampEdits(prev, next, now)
  return now
}

const sameRoutine = (a: Rec, b: Rec) =>
  JSON.stringify({ ...a, _ts: 0, _f: 0, _u: 0 }) === JSON.stringify({ ...b, _ts: 0, _f: 0, _u: 0 })

/**
 * Stamps `_ts` on every routine of `next` that is new or differs from its version in `prev` — the
 * edit time mergeStates needs to keep the routine edited last. The store runs it on every change
 * (useStore update), so no screen that edits a plan has to remember to. Mutates and returns `next`.
 */
export function stampRoutines<T>(
  prev: unknown = [],
  next: T = [] as T,
  now: number = Date.now(),
  putBack: (r: Rec) => boolean = () => false
): T {
  const before = new Map(
    list(prev)
      .filter(r => r?.id != null)
      .map(r => [r.id, r])
  )
  for (const r of list(next)) {
    if (!r || r.id == null) continue
    const old = before.get(r.id)
    if (!old && putBack(r)) continue
    if (!old || (old !== r && !sameRoutine(old, r))) stampEntry(old, r, now)
  }
  return next
}

const sameEntry = (a: Rec, b: Rec) =>
  JSON.stringify({ ...a, _ts: 0, _f: 0, _u: 0 }) === JSON.stringify({ ...b, _ts: 0, _f: 0, _u: 0 })

/**
 * Stamps `_ts` on every custom exercise of `next` that is new or differs from its version in
 * `prev`, the way stampRoutines does for a plan — the edit time mergeStates needs to keep the
 * version edited last. The store runs it on every change (useStore update). Mutates and returns
 * `next`.
 */
export function stampCustomEx<T>(prev: unknown = [], next: T = [] as T, now: number = Date.now()): T {
  const before = new Map(
    list(prev)
      .filter(c => c?.id != null)
      .map(c => [c.id, c])
  )
  for (const c of list(next)) {
    if (!c || typeof c !== 'object' || c.id == null) continue
    const old = before.get(c.id)
    if (!old || (old !== c && !sameEntry(old, c))) stampEntry(old, c, now)
  }
  return next
}

/** stampCustomEx for any list of entries with ids: equipment profiles, gym cards. */
export function stampEntries<T>(prev: unknown = [], next: T = [] as T, now: number = Date.now()): T {
  return stampCustomEx(prev, next, now)
}

// What `local` holds that `server` does not: the workouts and weigh-ins a device logged while it
// was signed out, and the custom exercises they use. Sign-in asks about these before the server's
// profile replaces the local copy; zero of each means there is nothing to ask about.
// A weigh-in on a day the server has one too counts when it differs and was entered later — the
// one "Add them" keeps (mergeBodyweight). Counted only on days the server lacked, a weigh-in
// made on the phone on a day the profile already had one was dropped without the question ever
// being asked. Weights are compared in the server's unit.
export interface LocalExtras {
  workouts: number
  bodyweight: number
  customEx: number
  routines?: number
  setup?: number
}
export function localExtras(local: Doc | null | undefined, server: Doc | null | undefined): LocalExtras {
  const have = new Set(list(server?.workouts).map(workoutKey))
  const days = new Map(
    list(server?.bodyweight)
      .filter(e => e && e.d != null)
      .map(e => [e.d, e])
  )
  const ex = new Set(list(server?.customEx).map(e => e?.id))
  const from = unitOf(local),
    to = unitOf(server)
  const differs = (mine: Rec, theirs: Rec) =>
    (Number(mine.t) || 0) > (Number(theirs.t) || 0) && Number(convertBodyWeight(mine.w, from, to)) !== Number(theirs.w)
  // Routines, and the rest of what a device sets up (plan days, exercise notes, gym cards,
  // equipment profiles), count too: a guest who only built a plan was never asked, and signing in
  // dropped it. Present only when there are any.
  const ids = (f: string) => new Set(list(server?.[f]).map(x => x?.id))
  const routines = list(local?.routines).filter(r => r && r.id != null && !ids('routines').has(r.id)).length
  const keysNew = (f: string) => {
    const lm = local?.[f],
      sm = server?.[f]
    return Object.entries(isMap(lm) ? lm : {}).filter(
      ([k, v]) => v != null && !(Array.isArray(v) && !v.length) && !(isMap(sm) && k in sm)
    ).length
  }
  const measured = new Set(list(server?.measurements).map(e => e?.d))
  const setup =
    ['gymCards', 'equipProfiles'].reduce(
      (n, f) => n + list(local?.[f]).filter(x => x && x.id != null && !ids(f).has(x.id)).length,
      0
    ) +
    list(local?.measurements).filter(e => e && e.d != null && !measured.has(e.d)).length +
    Object.entries(isMap(local?.dayNotes) ? local.dayNotes : {}).filter(
      ([k, v]) => readNote(v) && !readNote(isMap(server?.dayNotes) ? server.dayNotes[k] : undefined)
    ).length +
    keysNew('week') +
    keysNew('dayPlan') +
    keysNew('exNotes') +
    keysNew('exAliases') +
    keysNew('exShownName') +
    keysNew('programmes')
  return {
    workouts: list(local?.workouts).filter(w => !have.has(workoutKey(w))).length,
    bodyweight: list(local?.bodyweight).filter(
      e => e && e.d != null && (!days.has(e.d) || differs(e, days.get(e.d) as Rec))
    ).length,
    customEx: list(local?.customEx).filter(e => e && !ex.has(e.id)).length,
    ...(routines ? { routines } : {}),
    ...(setup ? { setup } : {})
  }
}
