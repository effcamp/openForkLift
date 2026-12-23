// Supersets of a running workout (#568): an exercise joins another one or a superset wherever that stands in the
// list, and any member of one can leave it. Only today's order and links change: the sets, what was logged on them and
// the routine stay as they are.
//
// A superset's name, rest and clock are on each member's `target` (superset-meta.ts). One that joins takes those of
// the superset, and one that leaves drops them, so nothing that reads the workout later finds it linked still.
//
// Where a round stands is the marker's business (supersetFlow.ts supersetFlowStep): the members before it have done
// the round, the marker's own and those after it still owe it. So one that joins goes last and owes the round, and
// nobody is asked twice or passed over. `ahead` says how many more sets it had done by then than the others had
// done rounds, which the count of a round leaves out (supersetFlow.ts opensRound).
import { hasOpenSets } from './cut-sets.ts'
import { supersetUnits, unitOf } from './history.ts'
import type { Entry, SetRow } from './model.ts'
import { supersetMeta } from './superset-meta.ts'
import { supersetFlowStep, workSetsDone } from './supersetFlow.ts'
import { hasCompletedWork } from './workout-model.ts'

/** The running session: its exercises, and which one the marker is on. */
interface Running {
  entries: Entry[]
  cur?: number
}
/** The order after a change: new position -> old index, for whatever points at an exercise by its index. */
export interface Moved {
  indices: number[]
}
interface Options {
  /** The marker stays on its exercise: a past workout being logged, or a saved one being edited. */
  parked?: boolean
}

// One side of a set done and the other still to do, on one row or on a row a side.
function betweenSides(sets: readonly SetRow[], i: number): boolean {
  const row = sets[i]
  const next = sets[i + 1]
  return !!row && (!row.done || (row.side === 'L' && next?.side === 'R' && !next.done))
}

/** The exercise a unit goes on with: the one after the set ticked last, as if the marker had never left. Null when
 *  nothing is left to do in it. */
export function unitGoesOnAt(entries: readonly Entry[], unit: readonly number[]): number | null {
  let last: { idx: number; i: number; at: number } | null = null
  for (const idx of unit)
    entries[idx]?.sets.forEach((row, i) => {
      const at = Number(row.at) || 0
      if (at > 0 && hasCompletedWork(row) && at >= (last?.at ?? 0)) last = { idx, i, at }
    })
  const from = last as { idx: number; i: number } | null
  const first = unit.find(idx => hasOpenSets(entries[idx])) ?? null
  if (!from || unit.length < 2) return first
  if (betweenSides(entries[from.idx]?.sets ?? [], from.i)) return from.idx
  return supersetFlowStep(entries, unit, from.idx)?.nextIdx ?? null
}

// An exercise on its own again: nothing of the superset it was in.
function release(entry: Entry): void {
  delete entry.sg
  delete entry.ahead
  if (!entry.target) return
  const { sg: _sg, sgName: _name, sgRest: _rest, sgCircuit: _clock, ...own } = entry.target
  entry.target = own
}

// The members that stay when one leaves: a single one is no superset any more.
function closeUp(entries: readonly Entry[], left: readonly number[]): void {
  const alone = left.length === 1 ? entries[left[0] ?? -1] : undefined
  if (alone) release(alone)
}

function freshId(entries: readonly Entry[]): string {
  let n = 1
  while (entries.some(e => e.sg === `live-${n}`)) n++
  return `live-${n}`
}

// One id, and one name, rest and clock, on all of a unit and the one that joins it.
function link(entries: readonly Entry[], unit: readonly number[], joins: Entry): void {
  const members = unit.flatMap(idx => entries[idx] ?? [])
  const clock = members.find(e => e.target?.sgCircuit)?.target?.sgCircuit
  // An exercise on its own has no name or rest to give, only what an old superset left on it.
  const { name, rest } =
    unit.length > 1 || clock ? supersetMeta(entries, unit, { onTarget: true }) : { name: '', rest: 0 }
  // A routine and a copy of it done together share their ids: then two supersets of one id could end up side by side.
  const { sg: own } = members[0] ?? {}
  const taken = entries.some(e => e.sg === own && e !== joins && !members.includes(e))
  const sg = own && !taken ? own : freshId(entries)
  for (const entry of [...members, joins]) {
    const { ahead } = entry
    release(entry)
    if (ahead && unit.length > 1 && entry !== joins) entry.ahead = ahead
    entry.sg = sg
    if (entry.target)
      entry.target = {
        ...entry.target,
        sg,
        ...(name ? { sgName: name } : {}),
        ...(rest > 0 ? { sgRest: rest } : {}),
        ...(clock ? { sgCircuit: { ...clock } } : {})
      }
  }
}

const markerOf = ({ entries, cur }: Running): Entry | undefined => (cur == null ? undefined : entries[cur])

// Who has the next set of a unit: the marker's exercise while the marker is in it.
function nextIn(active: Running, unit: readonly number[]): Entry | undefined {
  const marker = markerOf(active)
  if (active.cur != null && unit.includes(active.cur) && hasOpenSets(marker)) return marker
  return active.entries[unitGoesOnAt(active.entries, unit) ?? -1]
}

function reorder(active: Running, indices: number[], marker: Entry | undefined): Moved {
  const next = indices.flatMap(i => active.entries[i] ?? [])
  active.entries.splice(0, active.entries.length, ...next)
  if (marker) active.cur = active.entries.indexOf(marker)
  return { indices }
}

/**
 * Links exercise `index` to the exercise or superset that holds `other`, and moves it there, behind the others. It may
 * come out of another superset. With the marker on it, the marker goes where the superset goes on. Null when there
 * is nothing to do.
 */
export function joinSuperset(
  active: Running,
  index: number,
  other: number,
  { parked = false }: Options = {}
): Moved | null {
  const { entries } = active
  const joins = entries[index]
  const units = supersetUnits(entries)
  const unit = unitOf(units, other)
  if (!joins || !entries[other] || unit.includes(index)) return null
  const marker = markerOf(active)
  const next = nextIn(active, unit)

  link(entries, unit, joins)
  closeUp(
    entries,
    unitOf(units, index).filter(i => i !== index)
  )
  const ahead = next ? workSetsDone(joins) - workSetsDone(next) : 0
  if (ahead && !parked) joins.ahead = ahead

  const indices = entries.map((_, i) => i).filter(i => i !== index)
  indices.splice(indices.indexOf(unit.at(-1) ?? other) + 1, 0, index)
  return reorder(active, indices, marker === joins && next && !parked ? next : marker)
}

/**
 * Takes exercise `index` out of its superset. The others stay together, so the first member ends up before them and any
 * other behind; one left alone is no superset any more. With the marker on it, the marker goes on to who is next
 * among the others. Null when it is in none.
 */
export function leaveSuperset(active: Running, index: number, { parked = false }: Options = {}): Moved | null {
  const { entries } = active
  const leaves = entries[index]
  const unit = unitOf(supersetUnits(entries), index)
  if (!leaves || unit.length < 2) return null
  const marker = markerOf(active)
  const next = entries[supersetFlowStep(entries, unit, index)?.nextIdx ?? -1]

  release(leaves)
  const left = unit.filter(i => i !== index)
  closeUp(entries, left)

  const indices = entries.map((_, i) => i)
  if (index !== unit[0]) {
    indices.splice(index, 1)
    indices.splice(indices.indexOf(left.at(-1) ?? index) + 1, 0, index)
  }
  return reorder(active, indices, marker === leaves && next && !parked ? next : marker)
}
