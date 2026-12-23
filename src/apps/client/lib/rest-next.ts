// The set a rest is for, in one line for the notification at its end (QOL Q6): "Bench press,
// 80 kg × 8", "Plank, 45 s", "Treadmill, 20 min", in the unit the exercise is shown in.
import { isWarmupRow, isSideSet } from '@forklift/core/workout-model'
import { isOff } from '@forklift/core/cut-sets'
import { modeOf, supersetUnits } from '@forklift/core/history'
import { fmtNum, exerciseNameText } from '@forklift/core/format'
import { t, tn } from '@forklift/core/i18n'
import { EXIDX } from '@forklift/core/exercises'
import { viewEntry, exUnitOf } from '@forklift/core/ex-unit'
import type { Entry, SetRow, State, Workout } from '@forklift/core/model'

const notDone = (s: SetRow | null | undefined): boolean =>
  !!s && !(isSideSet(s) ? s.sides.L.done && s.sides.R.done : s.done)

type FirstOpen = (idx: number) => { idx: number; i: number } | null

// Whether a rest leads to the exercise the marker is on: within a superset, after a round or an exercise (`rk`), and
// when its own exercise has nothing left. Exercises may have joined or left the superset since the rest began (#568).
const leadsToMarker = (rk: string | undefined, unit: readonly number[], cur: number, own: boolean): boolean =>
  unit.includes(cur) || rk === 'superset' || rk === 'exercise' || !own

// Round and round a superset from the exercise after `at`; one on its own is all of its unit.
function nextInUnit(unit: readonly number[], at: number, firstOpen: FirstOpen): ReturnType<FirstOpen> {
  const k = unit.indexOf(at)
  for (let j = 1; j <= unit.length; j++) {
    const hit = firstOpen(unit[(k + j) % unit.length] ?? at)
    if (hit) return hit
  }
  return null
}

/**
 * The set that comes after a rest started by entry `forIdx`, of the kind `rk`: where the marker is when the rest
 * leads there, else in a superset the next exercise of the group that still has a set to do (round and round), else
 * the same exercise, else the next exercise down the list with one. `{ idx, i }` or null when the workout is done.
 */
export function nextSetAfter(
  active: (Workout & { cur?: number }) | null | undefined,
  forIdx: number | null | undefined,
  rk?: string
): { idx: number; i: number } | null {
  const entries = active?.entries || []
  if (!entries.length) return null
  const firstOpen: FirstOpen = idx => {
    const i = (entries[idx]?.sets || []).findIndex((s, k) => notDone(s) && !isOff(entries[idx], k))
    return i >= 0 ? { idx, i } : null
  }
  const at =
    typeof forIdx === 'number' && Number.isInteger(forIdx) && forIdx >= 0 && forIdx < entries.length
      ? forIdx
      : active?.cur || 0
  const unit = supersetUnits(entries).find(u => u.includes(at)) || [at]
  const cur = active?.cur ?? at
  const marked = cur !== at && leadsToMarker(rk, unit, cur, !!firstOpen(at)) ? firstOpen(cur) : null
  if (marked) return marked
  const near = nextInUnit(unit, at, firstOpen)
  if (near) return near
  for (let j = 1; j < entries.length; j++) {
    const hit = firstOpen((at + j) % entries.length)
    if (hit) return hit
  }
  return null
}

// What the set asks for: its minutes, its load and hold, or its load and reps.
function whatOf(s: SetRow, side: SetRow | null, mode: string, unit: string, entry: Entry): string {
  const w = Number(side ? side.w : s.w) || 0
  const r = Number(side ? side.r : s.r) || 0
  if (mode === 'cardio') {
    const min = Number(s.min) || 0
    return min > 0 ? t('{0} min', fmtNum(min)) : ''
  }
  if (mode === 'time') {
    const sec = Number(s.sec ?? entry.target?.sec) || 0
    const hold = sec > 0 ? t('{0} s', sec) : ''
    return [w > 0 ? `${fmtNum(w)} ${unit}` : '', hold].filter(Boolean).join(', ')
  }
  if (!(r > 0)) return ''
  const what = w > 0 ? `${fmtNum(w)} ${unit} × ${r}` : tn('{0} rep', '{0} reps', r)
  return side ? what + ' ' + t('per side') : what
}

/** The next set after a rest started by entry `forIdx`, as a line, or '' when nothing is left. */
export function restNextLine(
  S: Partial<State> | null | undefined,
  forIdx: number | null | undefined,
  rk?: string
): string {
  const next = nextSetAfter(S?.active, forIdx, rk)
  if (!next || !S?.active) return ''
  const entry = S.active.entries[next.idx]
  if (!entry) return ''
  const view = viewEntry(S, entry) || entry
  const s = view?.sets?.[next.i]
  if (!s) return ''
  const ex = EXIDX[entry.id]
  const name = (ex ? exerciseNameText(ex) : entry.n) || ''
  const unit = exUnitOf(S, entry.id)
  const mode = modeOf({ ...(entry.target || {}), id: entry.id })
  const side = isSideSet(s) ? s.sides.L : null
  const what = whatOf(s, side, mode, unit, entry)
  return [name, isWarmupRow(s) ? t('Warm-up') : '', what].filter(Boolean).join(', ')
}

/** The notification's title at the end of a rest: the next set when there is one. */
export const restOverTitle = (line: string): string =>
  line ? t('Rest’s over: {0}', line) : t('Rest’s over. Next set!')
