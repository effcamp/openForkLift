import { workoutDay, workoutAt } from '@forklift/core/history'
import { todayISO, isoOf, weekKey, weekStartOf } from '@forklift/core/format'
import { TARGET_MUSCLES, targetOf } from '../../../lib/muscle-targets.ts'
import { MUSCLES, loadOfWorkouts, loadOfWeeklyPlan, muscleBalanceWindow } from '@forklift/core/muscles'
import { isHardSet } from '../../../lib/effort.ts'
import type { State, Workout } from '@forklift/core/model'
import { round1 } from '../common.ts'

// The weeks a window spans, so a 30-day, 90-day or all-time window reads as sets a week and can sit
// against the same weekly target range as this week does. All time runs from the first workout.
function weeksIn(win: number, workouts: Workout[], now: number) {
  if (win) return win / 7
  const first = Math.min(...(workouts || []).map(workoutAt).filter(Number.isFinite))
  return Number.isFinite(first) ? Math.max(1, (now - first) / (7 * 86400000)) : 1
}

const MUSCLE_ROWS = 5

/** What the Sets view counts, and over which stretch. */
export interface SetsPick {
  /** 'done', or 'planned' for the plan's own week. */
  mode: string
  /** Days; 7 is a calendar week, 0 all time. */
  win: number
  /** Weeks from this one, 0 or less. */
  weekOffset: number
  /** Only the sets taken near failure. */
  hard: boolean
}

/** The workouts a pick covers, with the sets they gave each muscle and the sets the plan gives. */
export function setsIn(S: State, { mode, win, weekOffset, hard }: SetsPick, now: number) {
  const workouts = S.workouts
  const ws = weekStartOf(S)
  const currentWeek = weekKey(todayISO(), ws)
  const selectedWeekDate = new Date(currentWeek + 'T12:00:00')
  selectedWeekDate.setDate(selectedWeekDate.getDate() + weekOffset * 7)
  const selectedWeek = isoOf(selectedWeekDate)
  const weekly = win === 7
  const planned = mode === 'planned'
  const inWin = weekly
    ? workouts.filter((workout: Workout) => {
        const day = workoutDay(workout)
        return !!day && weekKey(day, ws) === selectedWeek
      })
    : muscleBalanceWindow(workouts, win, now, todayISO(), ws)
  // Counting only the sets taken near failure turns the bars from "where did the volume go" into
  // "where did the stimulus go". Offered only when the window holds ratings at all, since with
  // none the hard view would just be empty and read as "you trained nothing".
  const rated = inWin.some(w => w.entries.some(e => e.sets.some(s => s.done && isHardSet(s))))
  const on = !planned && !weekly && hard && rated
  const done = loadOfWorkouts(inWin, on ? isHardSet : null)
  const plan = loadOfWeeklyPlan(S)
  const hasPlan = Object.values(plan).some(v => (v ?? 0) > 0)
  const weeks = weekly ? 1 : weeksIn(win, inWin, now)
  const tickOn = !planned && weekly && weekOffset === 0 && hasPlan
  return { planned, weekly, selectedWeek, inWin, rated, on, done, plan, hasPlan, weeks, tickOn }
}
export type SetsIn = ReturnType<typeof setsIn>

/** One muscle's bar: the sets, its target range, and the plan's tick. */
export interface MuscleRow {
  m: string
  v: number
  range: [number, number] | null
  plan: number | null
}

/** A bar per muscle (the picked one, the first few, or all of them) and the muscles left untrained. */
export function muscleRows(S: State, sets: SetsIn, sel: string | null, more: boolean) {
  const { planned, done, plan, weeks, tickOn } = sets
  const rowOf = (m: string): MuscleRow => ({
    m,
    v: round1(planned ? plan[m] : (done[m] || 0) / weeks),
    range: targetOf(S, m),
    plan: tickOn ? round1(plan[m]) : null
  })
  // The ten main muscles (they have a target range), most sets first, and any other muscle that got
  // or is planned sets after them. Five rows until Show more; a muscle not trained and not on a row
  // is a chip under the bars, so each muscle shows up once.
  const byLoad = (a: MuscleRow, b: MuscleRow) =>
    b.v - a.v || (b.plan || 0) - (a.plan || 0) || MUSCLES.indexOf(a.m) - MUSCLES.indexOf(b.m)
  const main = TARGET_MUSCLES.map(rowOf).sort(byLoad)
  const extra = MUSCLES.filter(m => !TARGET_MUSCLES.includes(m))
    .map(rowOf)
    .filter(r => r.v > 0 || (r.plan ?? 0) > 0)
    .sort(byLoad)
  const all = [...main, ...extra]
  // One scale for every row, so a longer bar is more sets wherever it sits.
  const top = Math.max(1, ...all.map(r => Math.max(r.v, r.plan || 0, r.range ? r.range[1] : 0))) * 1.08
  const rows = sel ? [rowOf(sel)] : more ? all : all.slice(0, MUSCLE_ROWS)
  const onRows = new Set(rows.map(r => r.m))
  const missed = planned ? [] : MUSCLES.filter(m => !((done[m] ?? 0) > 0) && !onRows.has(m))
  return { top, rows, missed, foldable: all.length > MUSCLE_ROWS }
}
