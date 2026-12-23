// What you can change on a set of the open workout, straight in the store. Ticking a set and typing in
// its fields go through the screen instead (BlockProps onToggle, onField), which moves the session on.
import { replaceRows } from '@forklift/core/easy-session'
import { cascadeWeight, makeWarmupAt, makeWorkAt, setSpanAt } from '@forklift/core/history'
import { dropGrid } from '@forklift/core/plates'
import { inEntryUnit } from '@forklift/core/ex-unit'
import { withSetTag } from '@forklift/core/set-tags'
import { toggleSetBand } from '@forklift/core/bands'
import {
  addCluster,
  addDrop,
  addSideCluster,
  addSideDrop,
  clustersOf,
  dropsOf,
  isClusterSet,
  isFailureSet,
  isSideSet,
  markWarmupEdited,
  nextBurstReps,
  nextDropWeight,
  removeClusterAt,
  removeDropAt,
  removeSideClusterAt,
  removeSideDropAt,
  setClusterAt,
  setDropAt,
  setSideClusterAt,
  setSideDropAt,
  setSideField,
  toggleFailure,
  WEIGHT_ORIGIN_MANUAL
} from '@forklift/core/workout-model'
import { REST_MAX } from '../../lib/duration.ts'
import { followSet } from '../../lib/live-effort.ts'
import { normalizeTempo } from '../../lib/tempo.ts'
import { rerampOpen } from './reramp.ts'
import { type Live, type LiveEntry, type Sides, sidesIn, useLiveStore } from './types.ts'
import type { SetRow } from '@forklift/core/model'

const update = (fn: (s: Live) => void) => useLiveStore.getState().update(fn, true)

/** One row changed in the exercise's own unit. The row stays where it is: a drop is no new set. */
const changeRow = (entryIdx: number, i: number, fn: (row: SetRow) => SetRow) =>
  update(s =>
    inEntryUnit(s, entryIdx, (e: LiveEntry) => {
      const row = e.sets[i]
      if (row) e.sets[i] = fn(row)
    })
  )

/**
 * Finds the first row of set `i` again when a sheet's answer comes back. The sheet may outlive the set it
 * was opened for, so there is none once the rows moved or the workout changed.
 */
function rowLater(entryIdx: number, i: number) {
  const then = useLiveStore.getState().S.active
  const was = then?.entries?.[entryIdx]
  return (s: Live): { entry: LiveEntry; row: SetRow } | null => {
    const entry = s.active?.entries?.[entryIdx]
    if (!entry || s.active.id !== then?.id || entry.id !== was?.id || entry.sets.length !== was?.sets?.length)
      return null
    const row = entry.sets[setSpanAt(entry.sets, i)[0]]
    return row ? { entry, row } : null
  }
}

/** The set as a whole: its phase, its tag, its own rest and tempo. */
function setEdits(entryIdx: number) {
  const change = (i: number, fn: (row: SetRow) => SetRow) => changeRow(entryIdx, i, fn)
  return {
    change,
    tag: (i: number, id: string | null) => change(i, row => withSetTag(row, id)),
    band: (i: number, id: string) => change(i, row => toggleSetBand(row, id)),
    /** Warm-up or work is the row's phase; switching it moves the row to the edge of the warm-ups. */
    phase: (i: number, warm: boolean) =>
      update(s => {
        const e = s.active.entries[entryIdx]
        if (e) replaceRows(e, warm ? makeWarmupAt(e.sets, i) : makeWorkAt(e.sets, i))
      }),
    /** A timed per-side pair is one set, so both halves get it. */
    failure: (i: number) =>
      update(s => {
        const sets = s.active.entries[entryIdx]?.sets ?? []
        const [start, count] = setSpanAt(sets, i)
        const on = !isFailureSet(sets[i])
        for (let j = start; j < start + count; j++) if (isFailureSet(sets[j]) !== on) sets[j] = toggleFailure(sets[j])
      }),
    /**
     * One set's own rest for this session (#609): null takes it away, 0 is "No timer". It sits on the
     * set's first row, the one the rest flow reads (ownSetRest). Answers the function that saves it.
     */
    rest: (i: number) => {
      const later = rowLater(entryIdx, i)
      return (sec: number | null) =>
        update(s => {
          const row = later(s)?.row
          if (!row) return
          if (sec == null) delete row.restSec
          else row.restSec = Math.max(0, Math.min(REST_MAX, Math.round(sec)))
        })
    },
    /** One set's own tempo for this session (#572), on its first row; null goes back to the exercise's. */
    tempo: (i: number, tempo: string | null) => {
      const later = rowLater(entryIdx, i)
      update(s => {
        const at = later(s)
        if (!at) return
        const v = normalizeTempo(tempo)
        if (!v || v === normalizeTempo(at.entry.target?.tempo)) delete at.row.tempo
        else at.row.tempo = v
      })
    },
    /**
     * One side of a unilateral row (issue #60), or both at once (#390): setSideField keeps the row's own r, w and effort in step,
     * so every other reader stays right. The tick goes through onToggleSide, for the rest timer.
     */
    side: (i: number, side: Sides, field: string, v: number | null) => {
      const keys = sidesIn(side)
      const typed = (row: SetRow) => keys.reduce((out, key) => setSideField(out, key, field, v), row)
      if (field !== 'w') return change(i, row => markWarmupEdited(typed(row), field))
      update(s =>
        inEntryUnit(s, entryIdx, (e: LiveEntry) => {
          const was = e.sets[i]
          if (!was) return
          const row = typed(was)
          for (const key of keys) if (row.sides) row.sides[key].weightOrigin = WEIGHT_ORIGIN_MANUAL
          e.sets[i] = markWarmupEdited(row, field)
          for (const key of keys)
            e.sets = cascadeWeight(e.sets, i, v, key, e.target?.backoffStep, { prev: was.sides?.[key]?.w })
          rerampOpen(s, e, i)
          followSet(s, e, i, field)
        })
      )
    }
  }
}

/**
 * Drops and bursts: they extend the row in place, so the card stays the same and no long rest starts. A
 * planned exercise arrives with them filled in (applyIntensifierPlan). On a per-side row each limb has
 * its own, so `side` names the one that is edited, or both.
 */
function extraEdits(S: Live, entry: LiveEntry, entryIdx: number) {
  const change = (i: number, fn: (row: SetRow) => SetRow) => changeRow(entryIdx, i, fn)
  const plan = entry.target?.intensifier
  return {
    addDrop: (i: number) =>
      change(i, row => {
        const pct = plan?.type === 'dropset' ? plan.pct : undefined
        // On a weight you can load: the plates you own, else the exercise's step (core/plates.ts).
        const grid = dropGrid(S, { ...entry.target, id: entry.id })
        if (isSideSet(row)) return addSideDrop(row, pct, grid)
        const last = dropsOf(row).at(-1)
        return addDrop(row, { w: nextDropWeight(last ? last.w : row.w || 0, pct, grid), r: row.r })
      }),
    removeDrop: (i: number, di: number) =>
      change(i, row => (isSideSet(row) ? removeSideDropAt(row, di) : removeDropAt(row, di))),
    drop: (i: number, di: number, field: string, v: number | null, side?: Sides) =>
      change(i, row =>
        isSideSet(row) && side
          ? sidesIn(side).reduce<SetRow>((out, key) => setSideDropAt(out, key, di, { [field]: v }), row)
          : setDropAt(row, di, { [field]: v })
      ),
    // A rest-pause row's own reps are the total across every burst, and the bursts its breakdown, so
    // adding, removing or editing one moves `r` by as much.
    addBurst: (i: number) =>
      change(i, row => {
        const restSec = plan?.type === 'restpause' || plan?.type === 'cluster' ? plan.restSec : S.restPauseSec || 15
        if (isSideSet(row)) return addSideCluster(row, restSec)
        const last = clustersOf(row).at(-1)
        const from = last ? last.r : row.r || 0
        // One more mini-set of a cluster set is another chunk of the same size; a burst halves.
        const added = isClusterSet(row) ? plan?.size || from || 1 : nextBurstReps(from)
        return { ...addCluster(row, { r: added, restSec }), r: (row.r || 0) + added }
      }),
    removeBurst: (i: number, ci: number) =>
      change(i, row => {
        if (isSideSet(row)) return removeSideClusterAt(row, ci)
        const removed = clustersOf(row)[ci]?.r || 0
        return { ...removeClusterAt(row, ci), r: Math.max(0, (row.r || 0) - removed) }
      }),
    burst: (i: number, ci: number, v: number | null, side?: Sides) =>
      change(i, row => {
        if (isSideSet(row) && side)
          return sidesIn(side).reduce<SetRow>((out, key) => setSideClusterAt(out, key, ci, v), row)
        const delta = (Number(v) || 0) - (clustersOf(row)[ci]?.r || 0)
        return { ...setClusterAt(row, ci, { r: v }), r: Math.max(0, (row.r || 0) + delta) }
      })
  }
}

export type Edits = ReturnType<typeof setEdits> & ReturnType<typeof extraEdits>
export const editsFor = (S: Live, entry: LiveEntry, entryIdx: number): Edits => ({
  ...setEdits(entryIdx),
  ...extraEdits(S, entry, entryIdx)
})
