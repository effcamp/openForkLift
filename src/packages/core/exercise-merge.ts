// Merge one exercise into another (#656, thanks @dbanno): an import from FitNotes or Strong left
// "Bench Press (Barbell)" as a custom exercise next to the catalogue's barbell bench press, and the
// history belongs on the catalogue one.
//
// Everything that names the exercise moves to the target:
//   - every logged entry (with its sets, notes, set videos and the workout's records list), in
//     every saved workout; each workout touched is stamped as edited, so a sync keeps this version
//   - routine slots (their sets, rest, warm-ups and progression come along) and their backups
//   - a programme's per-exercise targets (`t` keys `exId` and `rid:exId`)
//   - the kept working weight (the better of the two), the standing note (both, joined), the
//     aliases (both, plus the source's own name, so a search for it still finds the target), the
//     favourite star, and the per-exercise settings the target has none of yet: bar weight, plate
//     loading, what a dumbbell weight means, the machine's stack, its own weight unit
//   - Structural Balance's role overrides that picked it
// Then the source goes: a custom exercise is removed (its photo or video moves to the target when
// the target is your own exercise and has none). A catalogue exercise cannot be removed, so it is
// hidden instead (exercises.ts allExercises leaves it out) and searching its name finds the
// target through the alias.
//
// `S.exMerged` records each merge, `{ [sourceId]: { into, _ts } }`, stamped per key like the other
// settings maps (sync-merge.ts STAMPED_MAPS). It is how the merge stays a merge on every copy:
// a workout another device logged against the source before it heard of the merge is moved over
// when the two copies meet (sync-merge.ts mergeStates → applyExerciseMerges), and the MCP bridge
// reads it the same way (src/services/mcp/state.ts). Undo clears the record (`into: null`, stamped) and puts
// everything back as it was.
import { stampWorkout } from './sync-merge.ts'
import { betterWeight, isCustomEx, EXIDX } from './exercises.ts'
import { exerciseMuscleSnapshot } from './muscles.ts'
import { exerciseAliases, normalizeAliases } from './exercise-aliases.ts'
import { NOTE_MAX } from './history.ts'
import type { State } from './model.ts'

type Obj = Record<string, unknown>
// The profile as stored: any of it may be missing, or junk from an old copy, so it is read loosely.
interface RawEntry {
  id?: string
  sets?: unknown
  muscleSnapshot?: unknown
  n?: string
}
interface RawWorkout {
  id?: unknown
  d?: unknown
  start?: unknown
  entries?: unknown
  prs?: unknown
}
interface RawSlot {
  id?: string
  subs?: unknown
  subCfg?: unknown
}
interface RawEx {
  id?: string
  n?: string
  media?: unknown
}
type Draft = Obj & {
  workouts?: unknown
  routines?: unknown
  programmes?: unknown
  customEx?: unknown
  exMerged?: unknown
  exWeights?: unknown
  exNotes?: unknown
  exAliases?: unknown
  favEx?: unknown
  balanceOverrides?: unknown
  active?: { entries?: unknown } | null
}
type Profile = Partial<State> | Draft | null | undefined
/** What Undo needs: the touched workouts as they were, and the fields replaced whole. */
export interface MergeUndo {
  fromId: string
  toId: string
  before: Obj
}
export interface MergePreview {
  workouts: number
  sets: number
  routines: number
  programmes: number
  note: boolean
  custom: boolean
  same: boolean
}

const draftOf = (S: unknown): Draft | null | undefined => S as Draft | null | undefined
const isMap = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const list = <T = unknown>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T))
const mergedMap = (S: Draft | null | undefined): Record<string, { into?: string | null } | undefined> | null =>
  isMap(S?.exMerged) ? (S.exMerged as Record<string, { into?: string | null } | undefined>) : null

// Per-exercise settings maps: the target keeps its own, the source's moves only where it has none.
const MOVE_MAPS = ['barWeights', 'loadKind', 'plateUse', 'dbLoad', 'stackWeights', 'exUnit', 'liftKind']
// What an Undo puts back whole.
const RESTORE = [
  'routines',
  'programmes',
  'customEx',
  'exWeights',
  'exNotes',
  'exAliases',
  'exShownName',
  'favEx',
  'balanceOverrides',
  ...MOVE_MAPS
]

/** Where `id` went, following merges of merges; `id` itself when it was never merged. */
export function mergedInto(S: Profile, id: string): string {
  const m = mergedMap(draftOf(S)) || {}
  let cur = id
  for (let i = 0; i < 16; i++) {
    const into = m[cur]?.into
    if (!into || into === id) return cur
    cur = into
  }
  return cur
}

/** The ids merged away (catalogue exercises among them are hidden from the lists). */
export function mergedAway(S: Profile): Set<string> | null {
  const m = mergedMap(draftOf(S))
  if (!m) return null
  const out = new Set<string>()
  for (const [k, v] of Object.entries(m)) if (v?.into) out.add(k)
  return out.size ? out : null
}

const exOf = (S: Draft | null | undefined, id: string): RawEx | null =>
  list<RawEx | null>(S?.customEx).find(c => c?.id === id) || EXIDX[id] || null
const entryHas = (w: RawWorkout | null | undefined, id: string): boolean =>
  list<RawEntry | null>(w?.entries).some(e => e?.id === id)
const routineHas = (r: { ex?: unknown } | null | undefined, id: string): boolean =>
  list<RawSlot | null>(r?.ex).some(c => c?.id === id || list(c?.subs).includes(id))
const programmeHas = (p: unknown, id: string): boolean =>
  list<{ t?: unknown } | null>((p as { weeks?: unknown } | null | undefined)?.weeks).some(
    wk => isMap(wk?.t) && Object.keys(wk.t).some(k => k === id || k.endsWith(':' + id))
  )

/**
 * What a merge of `fromId` into `toId` would move, for the confirm sheet: counts of workouts,
 * logged sets, routines and programmes, and whether a note or aliases come along.
 */
export function mergePreview(SIn: Profile, fromId: string, toId: string | null): MergePreview {
  const S = draftOf(SIn)
  const workouts = list<RawWorkout | null>(S?.workouts).filter((w): w is RawWorkout => entryHas(w, fromId))
  const sets = workouts.reduce(
    (n, w) =>
      n +
      list<RawEntry | null>(w.entries)
        .filter(e => e?.id === fromId)
        .reduce((m, e) => m + list<{ done?: unknown } | null>(e?.sets).filter(s => s?.done).length, 0),
    0
  )
  return {
    workouts: workouts.length,
    sets,
    routines: list<{ ex?: unknown } | null>(S?.routines).filter(r => routineHas(r, fromId)).length,
    programmes: Object.values(isMap(S?.programmes) ? S.programmes : {}).filter(p => programmeHas(p, fromId)).length,
    note: !!String((isMap(S?.exNotes) ? S.exNotes[fromId] : null) || '').trim(),
    custom: list<RawEx | null>(S?.customEx).some(c => c?.id === fromId),
    same: fromId === toId
  }
}

/** Why a merge cannot happen, as an English key for t(), or null when it can. */
export function mergeBlocked(
  SIn: Profile,
  fromId: string | null | undefined,
  toId: string | null | undefined
): string | null {
  const S = draftOf(SIn)
  if (!fromId || !toId || fromId === toId) return 'Pick a different exercise.'
  if (mergedInto(S, toId) === fromId) return 'Pick a different exercise.'
  if (!exOf(S, toId)) return 'Pick a different exercise.'
  if (list<RawEntry | null>(S?.active?.entries).some(e => e?.id === fromId)) return 'Finish your current workout first'
  return null
}

// The entry's history snapshot follows the target: a custom target's own muscles and name, none
// for a catalogue one (the catalogue answers for it).
function retarget(e: RawEntry, toId: string, toEx: RawEx | null): void {
  e.id = toId
  if (toEx && isCustomEx(toEx)) {
    const snap = exerciseMuscleSnapshot(toEx)
    if (Object.keys(snap).length) e.muscleSnapshot = snap
    else delete e.muscleSnapshot
    if (toEx.n) e.n = toEx.n
  } else {
    delete e.muscleSnapshot
    delete e.n
  }
}

/**
 * Every place in `S` that still names `fromId`, moved to `toId`. With `stamp`, each workout it
 * changes is stamped as edited at `now` (an edit made here, which a sync must keep); without, it
 * is a merged copy being brought in line (applyExerciseMerges). Returns the ids of the workouts
 * it changed. Mutates `S`.
 */
function redirect(S: Draft, fromId: string, toId: string, { stamp = false, now = Date.now() } = {}): unknown[] {
  const changed = redirectWorkouts(S, fromId, toId, stamp, now)
  for (const r of list<{ ex?: unknown } | null>(S.routines)) {
    if (!r || !routineHas(r, fromId)) continue
    r.ex = list<RawSlot | null>(r.ex).map(c => (c ? redirectSlot(c, fromId, toId) : c))
  }
  if (isMap(S.programmes)) redirectProgrammes(S, fromId, toId)
  return changed
}

function redirectWorkouts(S: Draft, fromId: string, toId: string, stamp: boolean, now: number): unknown[] {
  const toEx = exOf(S, toId)
  const changed: unknown[] = []
  for (const w of list<RawWorkout | null>(S.workouts)) {
    if (!w || !entryHas(w, fromId)) continue
    for (const e of list<RawEntry | null>(w.entries)) if (e?.id === fromId) retarget(e, toId, toEx)
    if (Array.isArray(w.prs) && w.prs.includes(fromId))
      w.prs = [...new Set((w.prs as unknown[]).map(id => (id === fromId ? toId : id)))]
    if (stamp) stampWorkout(w, now)
    changed.push(w.id != null ? w.id : `${String(w.d)}|${String(w.start)}`)
  }
  return changed
}

// A routine's slot, and its backups, moved to the target.
function redirectSlot(c: RawSlot, fromId: string, toId: string): RawSlot {
  const next: RawSlot = c.id === fromId ? { ...c, id: toId } : { ...c }
  if (!Array.isArray(next.subs)) return next
  const subs = [...new Set((next.subs as unknown[]).map(id => (id === fromId ? toId : id)))].filter(
    id => id !== next.id
  )
  if (subs.length) next.subs = subs
  else delete next.subs
  // A backup's own plan (#978) follows it to its new id, unless the target has one already.
  if (isMap(next.subCfg)) {
    const cfg: Obj = { ...next.subCfg }
    if (cfg[fromId] && !cfg[toId]) cfg[toId] = cfg[fromId]
    delete cfg[fromId]
    for (const k of Object.keys(cfg)) if (!subs.includes(k)) delete cfg[k]
    if (Object.keys(cfg).length) next.subCfg = cfg
    else delete next.subCfg
  }
  return next
}

function redirectProgrammes(S: Draft, fromId: string, toId: string) {
  for (const [pid, p] of Object.entries(S.programmes as Obj)) {
    if (!programmeHas(p, fromId)) continue
    const np = clone(p) as { weeks?: unknown }
    for (const wk of list<{ t?: unknown } | null>(np.weeks)) {
      if (!wk || !isMap(wk.t)) continue
      const t: Obj = {}
      for (const [k, v] of Object.entries(wk.t)) {
        const nk = k === fromId ? toId : k.endsWith(':' + fromId) ? k.slice(0, -fromId.length) + toId : k
        if (!(nk in t) || nk === k) t[nk] = v
      }
      wk.t = t
    }
    S.programmes = { ...(S.programmes as Obj), [pid]: np }
  }
}

// The kept working weight: the better of the two (lighter on an assistance machine).
function keepBetterWeight(S: Draft, fromId: string, toId: string) {
  const ew: Record<string, { w?: unknown } | undefined> = isMap(S.exWeights)
    ? { ...(S.exWeights as Record<string, { w?: unknown } | undefined>) }
    : {}
  const fromW = ew[fromId]
  if (!fromW) return
  const a = Number(fromW.w) || 0,
    b = Number(ew[toId]?.w) || 0
  if (!b || (a && betterWeight(toId, a, b) === a && a !== b)) ew[toId] = { ...fromW }
  delete ew[fromId]
  S.exWeights = ew
}

// The standing note: both, the target's first.
function joinNotes(S: Draft, fromId: string, toId: string) {
  if (!isMap(S.exNotes) || !String(S.exNotes[fromId] || '').trim()) return
  const notes: Obj = { ...S.exNotes }
  const joined = [notes[toId], notes[fromId]].map(x => String(x || '').trim()).filter(Boolean)
  notes[toId] = [...new Set(joined)].join('\n').slice(0, NOTE_MAX)
  delete notes[fromId]
  S.exNotes = notes
}

// Aliases: the target's, the source's, and the source's own names, so searching for it lands here.
function joinAliases(
  S: Draft,
  fromId: string,
  toId: string,
  fromEx: ReturnType<typeof exOf>,
  toEx: ReturnType<typeof exOf>,
  names: unknown[]
) {
  const al: Record<string, unknown> = isMap(S.exAliases) ? { ...S.exAliases } : {}
  const ownNames = [fromEx?.n, ...names].filter(n => typeof n === 'string' && n.trim())
  const next = normalizeAliases([
    ...exerciseAliases(toEx || { id: toId }, al),
    ...(fromEx ? exerciseAliases(fromEx, al) : []),
    ...ownNames
  ]).filter(n => n.toLocaleLowerCase() !== String(toEx?.n || '').toLocaleLowerCase())
  if (next.length) al[toId] = next
  delete al[fromId]
  S.exAliases = al
}

// Per-exercise settings: the target keeps its own. A balance override that named the source names the target.
function moveSettings(S: Draft, fromId: string, toId: string, now: number) {
  for (const f of MOVE_MAPS) {
    const cur = S[f]
    if (!isMap(cur) || !(fromId in cur)) continue
    const m: Obj = { ...cur }
    const v = m[fromId]
    if (!(toId in m) && v != null) m[toId] = isMap(v) && v._ts != null ? { ...v, _ts: now } : v
    delete m[fromId]
    S[f] = m
  }
  if (!isMap(S.balanceOverrides)) return
  let touched = false
  const m: Obj = {}
  for (const [k, v] of Object.entries(S.balanceOverrides)) {
    if (isMap(v) && v.id === fromId) {
      m[k] = { ...v, id: toId, _ts: now }
      touched = true
    } else m[k] = v
  }
  if (touched) S.balanceOverrides = m
}

/**
 * Merges `fromId` into `toId` in `S` (a store draft) at `now`. Returns `{ undo }`: what Undo needs
 * to put it all back (the touched workouts as they were, and the fields replaced whole). Throws
 * with mergeBlocked's reason when it cannot happen.
 */
export function mergeExercise(
  SIn: Partial<State>,
  fromId: string,
  toId: string,
  { now = Date.now(), names = [] }: { now?: number; names?: unknown[] } = {}
): { undo: MergeUndo } {
  const S = draftOf(SIn) as Draft
  const blocked = mergeBlocked(SIn, fromId, toId)
  if (blocked) throw new Error(blocked)
  const fromEx = exOf(S, fromId),
    toEx = exOf(S, toId)
  const before: Obj = {}
  for (const f of RESTORE) before[f] = clone(S[f])
  before.workouts = clone(list<RawWorkout | null>(S.workouts).filter(w => entryHas(w, fromId)))
  before.exMerged = clone(mergedMap(S)?.[fromId] || null)

  redirect(S, fromId, toId, { stamp: true, now })

  keepBetterWeight(S, fromId, toId)
  joinNotes(S, fromId, toId)
  joinAliases(S, fromId, toId, fromEx, toEx, names)
  // The favourite star moves with it.
  if (Array.isArray(S.favEx) && S.favEx.includes(fromId))
    S.favEx = [...new Set((S.favEx as unknown[]).map(id => (id === fromId ? toId : id)))]
  moveSettings(S, fromId, toId, now)
  // The source itself: a custom exercise goes (its picture to an own target that has none).
  const customs = list<RawEx | null>(S.customEx)
  if (customs.some(c => c?.id === fromId)) {
    const src = customs.find(c => c?.id === fromId)
    S.customEx = customs
      .filter(c => c?.id !== fromId)
      .map(c => (c?.id === toId && src?.media && !c.media ? { ...c, media: src.media } : c))
  }
  S.exMerged = { ...(isMap(S.exMerged) ? S.exMerged : {}), [fromId]: { into: toId, _ts: now } }
  return { undo: { fromId, toId, before } }
}

/**
 * Puts a merge back (its Undo): the workouts it touched as they were (stamped again, so a sync
 * keeps them), every field it replaced, and its record cleared with a stamp of its own.
 */
export function undoMerge(SIn: Partial<State>, undo: MergeUndo | null | undefined, { now = Date.now() } = {}): void {
  if (!undo?.before) return
  const S = draftOf(SIn) as Draft
  const { before, fromId } = undo
  for (const f of RESTORE) {
    if (before[f] === undefined) delete S[f]
    else S[f] = clone(before[f])
  }
  const keyOf = (w: RawWorkout | null | undefined): unknown =>
    w?.id != null ? w.id : `${String(w?.d)}|${String(w?.start)}`
  const back = new Map(list<RawWorkout | null>(before.workouts).map(w => [keyOf(w), w]))
  S.workouts = list<RawWorkout | null>(S.workouts).map(w => {
    const old = back.get(keyOf(w))
    if (!old) return w
    const restored = clone(old)
    stampWorkout(restored, now)
    return restored
  })
  S.exMerged = { ...(isMap(S.exMerged) ? S.exMerged : {}), [fromId]: { into: null, _ts: now } }
}

/**
 * Brings a copy in line with the merges it records: anything that still names a merged-away
 * exercise (a workout another device logged before it heard of the merge, a routine from an
 * older backup) is moved to where that exercise went. Nothing is stamped: this is the same merge,
 * met again. Returns how many workouts it moved. Mutates `S`.
 */
export function applyExerciseMerges(SIn: Partial<State>): number {
  const S = draftOf(SIn) as Draft
  const away = mergedAway(S)
  if (!away) return 0
  let n = 0
  for (const fromId of away) {
    const toId = mergedInto(S, fromId)
    if (!toId || toId === fromId) continue
    n += redirect(S, fromId, toId).length
    const customs = list<RawEx | null>(S.customEx)
    if (customs.some(c => c?.id === fromId)) S.customEx = customs.filter(c => c?.id !== fromId)
  }
  return n
}
