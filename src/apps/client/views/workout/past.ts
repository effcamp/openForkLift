// What an exercise is measured against: its last session, its best, and the records it can beat today.
import { bestWeightFor, lastEntryFor } from '@forklift/core/history'
import { betterWeight } from '@forklift/core/exercises'
import { sessionHistory } from '@forklift/core/backfill'
import { entryDbLoad } from '@forklift/core/dumbbells'
import { formulaOf } from '@forklift/core/onerm'
import { isSideSet, isWarmupRow } from '@forklift/core/workout-model'
import { entryRecords, liveRecordsOn, recordBaseline, recordHint, recordHintsOn } from '../../lib/set-records.ts'
import { setTrendOn, setTrendsFor } from '../../lib/set-trend.ts'
import type { Block } from './block.ts'
import type { Live } from './types.ts'

/** The history as the session sees it: before its own day when it is logged into the past (sessionHistory),
 *  so "last time", the best set and the Best chip are not from later on. */
export type SessionHistory = ReturnType<typeof sessionHistory<Live>>

// Records on the set (lib/set-records.ts): the trophy on a set the moment it is ticked, and the quiet line
// before the next one saying how close it is. Rep work only, and not while a saved workout is being
// corrected: its records are History's to show.
function recordsOf({ S, entry, mode, props }: Block, H: SessionHistory) {
  const live = liveRecordsOn(S)
  // No record is dangled in front of an exercise made easier for today.
  const hints = recordHintsOn(S) && entry.easy !== true
  if (mode !== 'reps' || props.editing || !(live || hints)) return null
  const base = recordBaseline(H, entry.id, { as: entryDbLoad(entry), formula: formulaOf(S) })
  const next = hints ? entry.sets.findIndex(x => !x.done && !isWarmupRow(x)) : -1
  const row = entry.sets[next]
  // A per-side row is planned as one load for both sides: its first open side speaks for it.
  const side = isSideSet(row) ? (row.sides.L.done ? row.sides.R : row.sides.L) : row
  return {
    base,
    /** The records each set earned. */
    earned: live ? entryRecords(entry, base, formulaOf(S)) : null,
    /** The set up next, and how close it is to one. */
    next,
    hint: side ? recordHint({ w: side.w, r: side.r }, base, formulaOf(S)) : null
  }
}

// The heaviest logged set, or the working weight you kept. On an assistance machine the best is the least
// help, and a 0 on either side means "nothing logged" rather than a record (issue #232).
function bestOf({ entry, mode }: Block, H: SessionHistory): number {
  if (mode === 'cardio') return 0
  // In the meaning this session logs a dumbbell weight in (core/dumbbells.ts), so a past "40 total" is
  // not a record a "22 each" set has to beat.
  const logged = bestWeightFor(H, entry.id, entryDbLoad(entry))
  const kept = H.exWeights?.[entry.id]?.w || 0
  return logged > 0 && kept > 0 ? betterWeight(entry.id, logged, kept) : Math.max(logged, kept)
}

export function pastOf(b: Block) {
  const { S, entry } = b
  const H = sessionHistory(S)
  // The routine's own last session of this exercise (or any, for a routine that has none), the same one
  // the rows and the progression line were built from (#216).
  const last = lastEntryFor(H, entry.id, entry.rid)
  return {
    H,
    last,
    best: bestOf(b, H),
    records: recordsOf(b, H),
    /** Each finished set against the same set last time (#907), but not where today is lighter on purpose. Settings → Workout can switch it off. */
    trends: setTrendOn(S) && entry.easy !== true ? setTrendsFor(entry, last, { formula: formulaOf(S) }) : null
  }
}
export type Past = ReturnType<typeof pastOf>
