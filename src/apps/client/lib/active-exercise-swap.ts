import { hasOpenSets } from '@forklift/core/cut-sets'
import { supersetUnits, unitOf } from '@forklift/core/history'
import type { Entry } from '@forklift/core/model'
import { hasCompletedWork } from '@forklift/core/workout-model'

/** A ticked set, or one ticked on one side only. */
export function hasLoggedSet(entry: Pick<Entry, 'sets'> | null | undefined): boolean {
  return Array.isArray(entry?.sets) && entry.sets.some(hasCompletedWork)
}

/** The running session, as far as a swap touches it. */
interface SwapActive {
  entries: Entry[]
  cur?: number
}
export type SwapResult =
  | { inserted: boolean; index: number; needsConfirmation?: undefined }
  | { needsConfirmation: true; grouped: boolean; index: number }

// What an exercise has of its own, and leaves behind when another takes its place.
const NOT_CARRIED = new Set([
  'id',
  'target',
  'plan',
  'planned',
  'carried',
  'sets',
  'sg',
  'skipped',
  'cut',
  'easy',
  'optional'
])

const inRange = (list: unknown[], index: number): boolean => index >= 0 && index < list.length

// Just after the superset or circuit that holds entry `index` (after the entry itself when alone).
function afterUnit(entries: Entry[], index: number): number {
  const unit = unitOf(supersetUnits(entries), index)
  return unit.length > 1 ? (unit.at(-1) ?? index) + 1 : index + 1
}

/**
 * Swap one exact active-workout occurrence.
 *
 * Unlogged occurrences are replaced in place. Logged results are never relabelled: after explicit
 * confirmation, the replacement is inserted beside the original, whose open sets are cut the way
 * skipping it cuts them (core/cut-sets.ts): the replacement stands in for them. A logged group member also
 * requires an explicit choice to keep the replacement in the group or detach it after the group.
 */
export function swapActiveExercise(
  active: SwapActive | null | undefined,
  index: number,
  replacement: Entry | null | undefined,
  { loggedConfirmed = false, groupDisposition }: { loggedConfirmed?: boolean; groupDisposition?: string | null } = {}
): SwapResult | null {
  if (!active || !Array.isArray(active.entries) || !replacement || !inRange(active.entries, index)) return null

  const current = active.entries[index]
  if (!current) return null
  if (!hasLoggedSet(current)) {
    const metadata = Object.fromEntries(Object.entries(current).filter(([key]) => !NOT_CARRIED.has(key)))
    active.entries[index] = { ...metadata, ...replacement, ...(current.sg ? { sg: current.sg } : {}) }
    active.cur = index
    return { inserted: false, index }
  }

  if (!loggedConfirmed) return { needsConfirmation: true, grouped: !!current.sg, index }
  if (current.sg && groupDisposition !== 'keep' && groupDisposition !== 'detach') {
    return { needsConfirmation: true, grouped: true, index }
  }

  const keepGroup = current.sg && groupDisposition === 'keep'
  if (hasOpenSets(current)) current.skipped = true
  const insertAt = keepGroup ? index + 1 : afterUnit(active.entries, index)

  active.entries.splice(insertAt, 0, {
    ...replacement,
    // A swap does not change which routine the slot belongs to — carry its `rid` and `place` the same
    // way `sg` is carried, so a combined session's WorkoutDetail groups stay contiguous.
    ...(current.rid ? { rid: current.rid } : {}),
    ...(current.place !== undefined ? { place: current.place } : {}),
    ...(keepGroup ? { sg: current.sg } : {})
  })
  active.cur = insertAt
  return { inserted: true, index: insertAt }
}
