// Focused workout semantics shared by session, history, and strength views.
// Legacy records have no explicit phase or mode, so the defaults preserve main's work/reps shape.
import type { Cluster, Drop, Entry, SetMode, SetPhase, SetRow, SetShape } from './model.ts'

// 'distance' (Reddit, #1011/#1012): carries and sleds, a load over `m` metres per set.
const MODES: readonly string[] = ['reps', 'time', 'cardio', 'distance'] satisfies SetMode[]
const isMode = (token: string): token is SetMode => MODES.includes(token)

/** A set row, or anything a caller may hand over in its place (null, a legacy shape). */
export type RowLike = SetRow | null | undefined
/** One limb of a per-side row. */
export type Side = 'L' | 'R'

// Rows come from storage, imports and old backups: anything that is not an object reads as {}.
function objectOf(value: unknown): SetRow {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as SetRow) : {}
}

/** A limb of a per-side row, as sideOf normalises it. */
interface SideRow extends SetRow {
  w: number
  r: number
  done: boolean
}

const dropVolume = (d: Drop | null | undefined): number => (Number(d?.w) || 0) * (Number(d?.r) || 0)

function normalizedPhase(value: unknown, fallback: string = 'work'): SetPhase {
  const token = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (token === 'warmup' || token === 'warm-up' || token === 'warm_up') return 'warmup'
  if (token === 'work') return 'work'
  return fallback === 'warmup' ? 'warmup' : 'work'
}

/** Resolve a row's phase. An explicit phase wins over the legacy warmup boolean. */
export function phaseForSet(set: unknown, fallback: string = 'work'): SetPhase {
  const source = objectOf(set)
  if (source.phase != null && source.phase !== '') return normalizedPhase(source.phase, fallback)
  return source.warmup === true ? 'warmup' : normalizedPhase(undefined, fallback)
}

export function isWarmupRow(set: unknown): boolean {
  return phaseForSet(set) === 'warmup'
}

// A row's shape beyond warm-up/work: 'straight' (default), 'dropset' (a main set followed by
// weight drops logged with no rest) or 'restpause' (an activation set followed by short-rest
// bursts). Both extras ride on the row itself — same card, not a new set in the array — the
// same trick `phase` uses for warm-ups, so the rest of the app can keep reading a row's own
// `w`/`r` and stay correct without knowing this field exists.
export function setType(set: unknown): SetShape {
  const source = objectOf(set)
  return source.type === 'dropset' || source.type === 'restpause' ? source.type : 'straight'
}
export const isDropSet = (set: unknown): boolean => setType(set) === 'dropset'
export const isRestPauseSet = (set: unknown): boolean => setType(set) === 'restpause'
// A cluster set (1.4.5): one working set cut into mini-sets at the same weight, a short rest
// between them ("3+3+3, 20 s"). It rides on the rest-pause shape, a 'restpause' row whose `r` is
// the total and whose `clusters` are the mini-sets, plus `cluster: true` for its name. So volume,
// records, progression, export, sync and every older reader treat it exactly like the rest-pause
// row they already know; only the labels and the planner tell the two apart.
export const isClusterSet = (set: unknown): boolean => isRestPauseSet(set) && objectOf(set).cluster === true

// A set taken to failure (Discord request, roadmap "a universal AMRAP / to failure flag"). Not a
// third `type`: a drop-set or a rest-pause set can be taken to failure as well, so it is its own
// optional `failure: true` on the row, written only when on. Everything that reads `w`/`r` keeps
// treating the row as the work set it is (volume, records, progression); only effort reads it, as
// RIR 0 when nothing was rated by hand (effort.ts rirOf). A warm-up is never one, whatever it
// carries: the phase decides first, the way it does for every other reader.
export const isFailureSet = (set: unknown): boolean => {
  const source = objectOf(set)
  return source.failure === true && !isWarmupRow(source)
}

/** Flip a row's to-failure mark, dropping the key when it goes off so the row is what it was. */
export function toggleFailure(set: unknown): SetRow {
  const out: SetRow = { ...objectOf(set) }
  if (out.failure === true) delete out.failure
  else out.failure = true
  return out
}

/** A drop-set's weight drops, oldest first; empty for anything else. */
export function dropsOf(set: unknown): Drop[] {
  const source = objectOf(set)
  return isDropSet(source) && Array.isArray(source.drops) ? source.drops : []
}

/** A rest-pause set's short-rest bursts, oldest first; empty for anything else. */
export function clustersOf(set: unknown): Cluster[] {
  const source = objectOf(set)
  return isRestPauseSet(source) && Array.isArray(source.clusters) ? source.clusters : []
}

/**
 * Weight x reps from a drop-set's drops, on top of its own main set. The 1RM estimate and the
 * progression engine deliberately read only a row's own `w`/`r` (the heaviest effort), so this
 * is the one place a drop-set's extra volume gets added back in for totals.
 *
 * A rest-pause row is different: its own `r` IS the total (every burst's reps included), and
 * `clusters` is only how that total breaks down — not extra volume on top of it. Adding
 * `clustersOf(set)` here as well would double-count the same reps twice.
 */
export function extraVolumeOf(set: unknown): number {
  const source = objectOf(set)
  // A per-side set carries its drops on each side (issue #60), so the extra volume is the sum of
  // both sides' drops — the row itself has no `drops`. dropsOf reads a side's own {type,drops}.
  if (source.sides && isSideSet(source)) {
    return [source.sides.L, source.sides.R].reduce(
      (v, side) => v + dropsOf(side).reduce((n, d) => n + dropVolume(d), 0),
      0
    )
  }
  const drops = dropsOf(source)
  return drops.reduce((v, d) => v + dropVolume(d), 0)
}

/** Append a weight drop to a row, marking it a drop-set. */
export function addDrop(set: unknown, drop: Drop | null | undefined): SetRow {
  const prev = objectOf(set).drops
  const drops = Array.isArray(prev) ? prev : []
  return { ...objectOf(set), type: 'dropset', drops: [...drops, { w: Number(drop?.w) || 0, r: Number(drop?.r) || 0 }] }
}

/** Append a short-rest burst to a row, marking it a rest-pause set. */
export function addCluster(set: unknown, cluster: Cluster | null | undefined): SetRow {
  const prev = objectOf(set).clusters
  const clusters = Array.isArray(prev) ? prev : []
  return {
    ...objectOf(set),
    type: 'restpause',
    clusters: [...clusters, { r: Number(cluster?.r) || 0, restSec: Number(cluster?.restSec) || 0 }]
  }
}

/** Remove one drop by index. Clearing the last one reverts the row to a straight set. */
export function removeDropAt(set: unknown, i: number): SetRow {
  const drops = (objectOf(set).drops ?? []).filter((_, idx) => idx !== i)
  return drops.length ? { ...objectOf(set), drops } : { ...objectOf(set), type: 'straight', drops }
}

/** Remove one burst by index. Clearing the last one reverts the row to a straight set. */
export function removeClusterAt(set: unknown, i: number): SetRow {
  const clusters = (objectOf(set).clusters ?? []).filter((_, idx) => idx !== i)
  if (clusters.length) return { ...objectOf(set), clusters }
  const { cluster: _cluster, ...rest } = objectOf(set)
  return { ...rest, type: 'straight', clusters }
}

/** Patch one drop's fields in place (weight/reps steppers edit an existing drop). */
export function setDropAt<T>(set: T, i: number, patch: Drop): T | SetRow {
  const drops = (objectOf(set).drops ?? []).slice()
  const drop = drops[i]
  if (!drop) return set
  drops[i] = { ...drop, ...patch }
  return { ...objectOf(set), drops }
}

/** Patch one burst's fields in place (a reps stepper edits an existing burst). */
export function setClusterAt<T>(set: T, i: number, patch: Cluster): T | SetRow {
  const clusters = (objectOf(set).clusters ?? []).slice()
  const burst = clusters[i]
  if (!burst) return set
  clusters[i] = { ...burst, ...patch }
  return { ...objectOf(set), clusters }
}

/**
 * Suggested weight for the next drop: pct% lighter than the previous weight, on a weight you can
 * actually load. `grid` is the exercise's weight step (5 → 80 kg, not 80.5) or a function that
 * snaps a weight onto the plates you own (plates.ts dropGrid); without one it rounds to .5,
 * the way it always did. A drop never comes out at or above the weight it drops from.
 */
/** The exercise's weight step, or a function that snaps a weight onto the plates you own. */
export type DropGrid = number | ((weight: number, from?: number) => number) | null | undefined

export function nextDropWeight(prevWeight: unknown, pct: unknown = 20, grid?: DropGrid): number {
  const p = Math.min(90, Math.max(1, Number(pct) || 20))
  const prev = Math.max(0, Number(prevWeight) || 0)
  const raw = prev * (1 - p / 100)
  const tidy = (w: number) => Math.round(w * 1000) / 1000
  if (typeof grid === 'function') {
    const w = grid(raw, prev)
    if (Number.isFinite(w) && w >= 0) return tidy(w)
  } else if (Number(grid) > 0) {
    const step = Number(grid)
    let w = Math.round(raw / step) * step
    if (prev > 0 && w >= prev) w = prev - step
    return tidy(Math.max(0, w))
  }
  return Math.round(raw * 2) / 2
}

/** Suggested reps for the next rest-pause burst: roughly half the previous rep count. */
export function nextBurstReps(prevReps: unknown): number {
  return Math.max(1, Math.round((Number(prevReps) || 0) / 2))
}

/**
 * Split a rest-pause total (the extra reps you want past the activation set) into a descending,
 * roughly-halving sequence of bursts that adds back up to it — e.g. 12 -> [6, 3, 2, 1]. This is
 * what a planned rest-pause exercise configures directly, rather than a burst count picked by
 * hand: you say how many reps you want out of the whole rest-pause portion, not how many rests.
 */
/**
 * A cluster set's mini-sets: `total` reps cut into chunks of `size`. 9 by 3 is [3, 3, 3]. A
 * remainder of at least half a chunk is a mini-set of its own (11 by 3 is [3, 3, 3, 2]); a smaller
 * one goes onto the last chunk, since a lone single is not a mini-set anyone does (10 by 3 is
 * [3, 3, 4]).
 */
export function splitClusterReps(total: unknown, size: unknown): number[] {
  const n = Math.max(0, Math.round(Number(total) || 0))
  const k = Math.max(1, Math.round(Number(size) || 1))
  if (!n) return []
  const out = Array.from({ length: Math.floor(n / k) }, () => k)
  const rest = n - out.length * k
  if (rest) {
    if (out.length && rest < k / 2) out[out.length - 1] = k + rest
    else out.push(rest)
  }
  return out.length ? out : [n]
}

export function splitBurstReps(total: unknown): number[] {
  const bursts: number[] = []
  let remaining = Math.max(0, Math.round(Number(total) || 0))
  while (remaining > 0) {
    const burst = Math.min(remaining, nextBurstReps(remaining))
    bursts.push(burst)
    remaining -= burst
  }
  return bursts
}

// --- one-sided (unilateral) sets (issue #60) -------------------------------------------------
//
// A unilateral exercise (cfg.side, see history.ts isPerSide) is trained one limb at a time, and
// asymmetries are the whole point of tracking it — a stronger right that carries a weaker left is
// exactly what a single combined row hides. So a per-side row logs each side on its own: weight,
// reps, effort and its own done tick, held in `sides: { L, R }`.
//
// The row keeps a scalar summary for existing consumers. These fields cannot reconstruct
// asymmetric loads: volume and edits must read the individual sides instead.
//   r     = L.r + R.r   (the both-sides total, exactly what those readers expect of a per-side set)
//   w     = max(L.w, R.w)  (the heavier side; the two are usually equal)
//   done  = L.done && R.done  (a set counts done only once both sides are)
//   effort= the harder side's rating (lower RIR / higher RPE), for the history tail only
// `syncSideAggregate` recomputes those scalars from `sides` after any per-side edit.
export function isSideSet(set: unknown): set is SetRow & { sides: { L: SetRow; R: SetRow } } {
  const s = objectOf(set)
  return !!(s.sides && typeof s.sides === 'object' && s.sides.L && s.sides.R)
}

// A load explicitly changed by the user is protected from a later cascade. Missing provenance
// means the row was inherited from the preceding load, including rows written before this field
// existed. The marker is deliberately tiny and preserved on a side through aggregate resync.
export const WEIGHT_ORIGIN_MANUAL = 'manual'

// A warm-up you set up yourself (#525): its load, reps or length typed or stepped, or the row
// added by hand. "Planned sessions start from: Your last session" carries only these rows; a
// rung the ramp made stays automatic and is built again for the next session's work weight.
// Effort and ticks are not setup, so they leave the mark alone. Work rows never get it.
export const WARMUP_SETUP_FIELDS: readonly string[] = ['w', 'r', 'sec', 'min', 'speed', 'incline', 'level']
export function markWarmupEdited(row: SetRow, field?: string | null): SetRow {
  if (!isWarmupRow(row) || (field != null && !WARMUP_SETUP_FIELDS.includes(field))) return row
  return row.edited ? row : { ...row, edited: true }
}

/** Includes a completed limb even when its partner is still unchecked. */
export const hasCompletedWork = (set: RowLike): boolean =>
  isSideSet(set) ? set.sides.L.done === true || set.sides.R.done === true : set?.done === true

/** Actual completed load x reps; the scalar maximum weight is only a summary. */
export function completedVolumeOf(set: RowLike): number {
  if (isSideSet(set)) return completedVolumeOf(set.sides.L) + completedVolumeOf(set.sides.R)
  if (!set?.done) return 0
  return (Number(set.w) || 0) * (Number(set.r) || 0) + extraVolumeOf(set)
}

const sideOf = (value: unknown): SideRow => {
  const v = objectOf(value)
  const out: SideRow = { w: Number(v.w) || 0, r: Number(v.r) || 0, done: v.done === true }
  if (v.rir != null) out.rir = v.rir
  if (v.rpe != null) out.rpe = v.rpe
  if (v.weightOrigin === WEIGHT_ORIGIN_MANUAL) out.weightOrigin = WEIGHT_ORIGIN_MANUAL
  // A side can carry its own intensifier (issue #60): drop-sets and rest-pause bursts are logged
  // per limb, exactly like the main set, so the same {type, drops, clusters} shape rides on the
  // side. Reuses the row-level helpers below (addDrop/dropsOf/…), which read this very shape.
  if (v.type === 'dropset' || v.type === 'restpause') out.type = v.type
  if (v.cluster === true && v.type === 'restpause') out.cluster = true
  if (v.act === true && v.type === 'restpause') out.act = true
  if (Array.isArray(v.drops)) out.drops = v.drops
  if (Array.isArray(v.clusters)) out.clusters = v.clusters
  return out
}

// Build a per-side row from a plain row: each side starts as half the row's total reps (a unilateral
// target is always even, so the split is whole) at the same weight, carrying nothing done yet.
export function makeSideSet(row: unknown = {}): SetRow {
  const base = objectOf(row)
  const half = Math.round((Number(base.r) || 0) / 2)
  const w = Number(base.w) || 0
  const side = (): SetRow => ({ w, r: half, done: false })
  const next: SetRow = { ...base, sides: { L: side(), R: side() } }
  // effort/done/reps on the parent become derived — drop any straight-set leftovers so the row
  // carries one source of truth, then recompute the aggregate.
  delete next.rir
  delete next.rpe
  return syncSideAggregate(next)
}

// Recompute the row's scalar mirror from its two sides. No-op (returns a shallow copy) for a row
// that is not per-side, so callers can pipe every edit through it unconditionally.
export function syncSideAggregate(row: unknown): SetRow {
  const base = objectOf(row)
  if (!isSideSet(base)) return { ...base }
  const L = sideOf(base.sides.L)
  const R = sideOf(base.sides.R)
  const out: SetRow = { ...base, sides: { L, R }, r: L.r + R.r, w: Math.max(L.w, R.w), done: L.done && R.done }
  // The row's effort tail shows the harder side: fewer reps in reserve (lower RIR) or a higher RPE.
  // Only one scale is ever in play, matching how a straight row carries rir XOR rpe.
  delete out.rir
  delete out.rpe
  const rirs = [L.rir, R.rir].filter(v => v != null)
  const rpes = [L.rpe, R.rpe].filter(v => v != null)
  if (rirs.length) out.rir = Math.min(...rirs)
  else if (rpes.length) out.rpe = Math.max(...rpes)
  // Drops/clusters live on the sides now, so the row itself never carries them — only the shared
  // `type` so isDropSet/isRestPauseSet still classify the set. extraVolumeOf reads the sides.
  delete out.drops
  delete out.clusters
  delete out.type
  const sideType = setType(L) !== 'straight' ? setType(L) : setType(R)
  if (sideType !== 'straight') out.type = sideType
  return out
}

// Patch one field on one side ('L'|'R'), returning a new row with the aggregate resynced. A null
// value clears an optional field (effort), mirroring how a straight row drops the key.
export function setSideField(row: unknown, side: string, field: string, value: unknown): SetRow {
  const base = objectOf(row)
  if (!isSideSet(base) || (side !== 'L' && side !== 'R')) return { ...base }
  const cur: SetRow = { ...sideOf(base.sides[side]) }
  if (value == null && field === 'rir') delete cur.rir
  else if (value == null && field === 'rpe') delete cur.rpe
  else cur[field] = value
  return syncSideAggregate({ ...base, sides: { ...base.sides, [side]: cur } })
}

// Flip one side's done tick, resyncing the row's own done (true only when both sides are).
export function toggleSide(row: unknown, side: string): SetRow {
  const base = objectOf(row)
  if (!isSideSet(base) || (side !== 'L' && side !== 'R')) return { ...base }
  const cur = { ...sideOf(base.sides[side]), done: !sideOf(base.sides[side]).done }
  return syncSideAggregate({ ...base, sides: { ...base.sides, [side]: cur } })
}

/** Ticks both sides of a set, or unticks both once the whole set is done. */
export function toggleBothSides(row: unknown): SetRow {
  const done = !(row as SetRow)?.done
  return patchBothSides(row, side => ({ ...side, done }))
}

/**
 * Whether the two sides were logged, or are planned, with the same numbers: one row can then stand for
 * both. Only one side ticked counts as different, as that row would have to be ticked and open at once.
 */
export function sidesAgree(row: unknown): boolean {
  if (!isSideSet(row)) return true
  const { L, R } = row.sides
  const numbers = (value: SetRow) => {
    const side = sideOf(value)
    const drops = dropsOf(side).map(d => [d.w, d.r])
    const bursts = clustersOf(side).map(c => [c.r, c.restSec])
    return JSON.stringify([side.w, side.r, side.done, side.rir ?? null, side.rpe ?? null, drops, bursts])
  }
  return numbers(L) === numbers(R)
}

/**
 * Whether a per-side exercise is logged a side at a time. Both sides are normally one set, done back to back
 * and ticked together; they come apart where the numbers differ, and where the exercise has a break of its
 * own between its sides. `choice` is what was picked for it on screen, null for nothing.
 */
export function sidesApart(
  entry: { sets?: readonly unknown[]; target?: { sideRestSec?: unknown } | null } | null | undefined,
  choice: boolean | null = null
): boolean {
  if (!(entry?.sets ?? []).every(sidesAgree)) return true
  return choice ?? Number(entry?.target?.sideRestSec) > 0
}

// --- per-side intensifiers (drop-sets / rest-pause) --------------------------------------------
//
// On a unilateral set the intensifier is logged per limb too. The structure stays symmetric —
// both sides always carry the same number of drops/bursts — while each side's weights and reps
// are edited independently, mirroring how the main set works. These reuse the side-agnostic
// helpers above (addDrop/dropsOf/setDropAt/…) on each side object, then resync the aggregate.

// Apply an editing fn to a single side and resync (used to edit one side's drop/burst).
function patchSide(row: unknown, side: string, fn: (side: SideRow) => SetRow): SetRow {
  const base = objectOf(row)
  if (!isSideSet(base) || (side !== 'L' && side !== 'R')) return { ...base }
  return syncSideAggregate({ ...base, sides: { ...base.sides, [side]: fn(sideOf(base.sides[side])) } })
}
// Apply an editing fn to both sides and resync (used to add/remove a drop/burst symmetrically).
function patchBothSides(row: unknown, fn: (side: SideRow, name: Side) => SetRow): SetRow {
  const base = objectOf(row)
  if (!isSideSet(base)) return { ...base }
  return syncSideAggregate({ ...base, sides: { L: fn(sideOf(base.sides.L), 'L'), R: fn(sideOf(base.sides.R), 'R') } })
}

// Append a drop to both sides, each seeded from its own side's weight (pct lighter) and reps.
// `grid` as nextDropWeight's.
export function addSideDrop(row: unknown, pct?: unknown, grid?: DropGrid): SetRow {
  return patchBothSides(row, side => {
    const last = dropsOf(side).at(-1)
    const base = last ? last.w : side.w
    return addDrop(side, { w: nextDropWeight(base, pct, grid), r: side.r })
  })
}
export function removeSideDropAt(row: unknown, i: number): SetRow {
  return patchBothSides(row, side => removeDropAt(side, i))
}
export function setSideDropAt(row: unknown, side: string, i: number, patch: Drop): SetRow {
  return patchSide(row, side, sd => setDropAt(sd, i, patch))
}

// Append a rest-pause burst to both sides, each seeded from its own side's rep count. The side's
// own `r` grows by the added burst, mirroring the non-per-side rule that a rest-pause row's `r`
// is the running total across its bursts.
export function addSideCluster(row: unknown, restSec?: number | null): SetRow {
  return patchBothSides(row, side => {
    const last = clustersOf(side).at(-1)
    const base = last ? last.r : side.r
    const added = nextBurstReps(base)
    return { ...addCluster(side, { r: added, restSec }), r: side.r + added }
  })
}
export function removeSideClusterAt(row: unknown, i: number): SetRow {
  return patchBothSides(row, side => {
    const removed = clustersOf(side)[i]?.r || 0
    return { ...removeClusterAt(side, i), r: Math.max(0, side.r - removed) }
  })
}
export function setSideClusterAt(row: unknown, side: string, i: number, r: unknown): SetRow {
  return patchSide(row, side, sd => {
    const delta = (Number(r) || 0) - (clustersOf(sd)[i]?.r || 0)
    return { ...setClusterAt(sd, i, { r: r as number | null }), r: Math.max(0, sd.r + delta) }
  })
}

export function normalizeMode(value: unknown, fallback: string = 'reps'): SetMode {
  const token = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (isMode(token)) return token
  return isMode(fallback) ? fallback : 'reps'
}

function modeFromUnit(value: unknown): SetMode | null {
  const token = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (['rep', 'reps', 'repetition', 'repetitions'].includes(token)) return 'reps'
  if (['sec', 'secs', 'second', 'seconds'].includes(token)) return 'time'
  if (['min', 'mins', 'minute', 'minutes'].includes(token)) return 'cardio'
  return null
}

function explicitMode(source: unknown): SetMode | null {
  const value = objectOf(source).mode
  const token = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return isMode(token) ? token : modeFromUnit(objectOf(source).unit)
}

function inferredMode(source: unknown): SetMode | null {
  const value = objectOf(source)
  const explicit = explicitMode(value)
  if (explicit) return explicit
  if (typeof value.mode === 'string' && value.mode.trim().toLowerCase() === 'amrap') return 'reps'
  if (value.min != null || value.speed != null) return 'cardio'
  if (value.sec != null || value.seconds != null || value.durationSec != null) return 'time'
  if (value.m != null && value.r == null) return 'distance'
  if (value.r != null || value.reps != null || value.actualReps != null) return 'reps'
  return null
}

/** Resolve one row's mode: explicit row, parent target, then legacy result fields. */
export function modeForSet(set: unknown, target: unknown = {}): SetMode {
  return explicitMode(set) || inferredMode(target) || inferredMode(set) || 'reps'
}

/** Resolve a single mode for an entry; mixed work-row modes intentionally return null. */
export function modeForEntry(entry: Partial<Entry> | null | undefined, fallback: string | null = null): SetMode | null {
  const source = objectOf(entry)
  const target = objectOf(source.target || source)
  const sets: unknown[] = Array.isArray(source.sets) ? source.sets : []
  const work = sets.filter(set => !isWarmupRow(set))
  const observed = work.length ? work : sets
  const modes = [...new Set(observed.map(set => modeForSet(set, target)))]
  if (modes.length > 1) return null
  if (modes[0]) return modes[0]
  const targetMode = inferredMode(target)
  if (targetMode) return targetMode
  return fallback == null ? modeForSet(source, target) : normalizeMode(fallback)
}
