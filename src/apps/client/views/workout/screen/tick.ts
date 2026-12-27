// Ticking a set: the one place it happens, whether you tap the circle, hold a set to its end, press a key or
// use the lock screen. What comes after the tick (the rest, the next exercise) is in after-tick.ts.
import { hasOpenSets } from '@forklift/core/cut-sets'
import { entryDbLoad } from '@forklift/core/dumbbells'
import { exView } from '@forklift/core/ex-unit'
import { isAssisted } from '@forklift/core/exercises'
import { sessionHistory } from '@forklift/core/backfill'
import { fmtNum } from '@forklift/core/format'
import { bestWeightForEntry, lastEntryFor, supersetUnits, unitOf } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import { formulaOf } from '@forklift/core/onerm'
import { nextUnfinishedUnit } from '@forklift/core/supersetFlow'
import { isSideSet, type Side, toggleBothSides, toggleSide } from '@forklift/core/workout-model'
import { isPaused, resumeWorkout } from '@forklift/core/workout-pause'
import { entryRecords, liveRecordsOn, recordBaseline, recordSoundOn } from '../../../lib/set-records.ts'
import { beep, vibrate } from '../../../lib/sound.ts'
import { bestsFor, lastRowFor, oddValues } from '../../../lib/typo-check.ts'
import { confirmSheet, workoutCompleteSheet } from '../../../sheets.tsx'
import { useUI } from '../../../store/useUI.ts'
import type { FocusProgress, Live, LiveEntry } from '../types.ts'
import { moveOn, restBetweenSides } from './after-tick.ts'
import type { Flow } from './flow.ts'
import { isEditing, liveState, modeAt, toast, update } from './live.ts'

/** Which tick: a set, or one side of it. */
export interface TickAt {
  idx: number
  i: number
  side?: Side | null
}

export interface TickOpts {
  /** The hold that ticks this set has just ended with its own chime (below). */
  quiet?: boolean
  /** When it was done, for a tick heard of later (the notification's, the widget's). Now otherwise. */
  when?: number
  onFocusProgress?: FocusProgress
}

// `quiet`: the hold that ticks this set has just ended with the chime and its buzz pattern
// (store/useUI.ts). The tick's own beep would sound over the chime's first note and clip it,
// and its short buzz would cut the pattern off: a new vibrate call replaces the running one.
// A set that just set a record (lib/set-records.ts) gets its own buzz and, with sounds on, two
// bright notes after the tick's beep: the trophy on the row says which record it was.
const cheerRecord = (idx: number, i: number) => {
  const st = liveState()
  const e = st.active?.entries?.[idx]
  if (!e || !liveRecordsOn(st) || modeAt(idx) !== 'reps') return
  const formula = formulaOf(st)
  const kinds =
    entryRecords(e, recordBaseline(sessionHistory(st), e.id, { as: entryDbLoad(e), formula }), formula)[i] || []
  if (!kinds.length) return
  vibrate([40, 60, 40, 60, 120])
  if (recordSoundOn(st)) {
    beep(st.sound, 1320, 0.1, 0.14)
    beep(st.sound, 1760, 0.22, 0.26)
  }
}

// Ticking a set ends the typing in that row: drop the keyboard before the rest timer, the
// effort sheet or the next exercise moves in. WebKit keeps the input focused across the
// button tap, and a focused input with its keyboard gone is what leaves the tab bar
// mid-screen on iOS (lib/viewport-guard.ts).
export function dropKeyboard() {
  if (typeof document === 'undefined') return
  const a = document.activeElement as HTMLElement | null
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) a.blur?.()
}

// Flips the row's tick, and says whether the set is now done.
function flip(e: LiveEntry, { i, side }: TickAt, editing: boolean, when = Date.now()): boolean {
  // A per-side tick flips just that side; the row's own `done` (both sides) is then
  // recomputed by toggleSide, so every completion check below still reads a single boolean.
  // The whole row of one (its one tick, the notification's Log set) takes both sides with it.
  if (side) e.sets[i] = toggleSide(e.sets[i]!, side)
  else if (isSideSet(e.sets[i])) e.sets[i] = toggleBothSides(e.sets[i])
  else e.sets[i]!.done = !e.sets[i]!.done
  const row = e.sets[i]!
  // When the work happened, for the session's end (core/finish-workout.ts sessionEnd).
  if (!editing && (side ? row.sides![side].done : row.done)) row.at = when
  // A finished row has no use for a plan set aside by a hold that did not finish.
  if (row.done && row.planSec != null) delete row.planSec
  return !!row.done
}

interface Ticked {
  checked: boolean
  /** It was the exercise's last open set, or the workout's. */
  exDone: boolean
  workoutDone: boolean
}

function writeTick(at: TickAt, quiet: boolean, when?: number): Ticked {
  const was = liveState()
  const A = was.active
  const editing = isEditing()
  const out: Ticked = { checked: false, exDone: false, workoutDone: false }
  update((s: Live) => {
    const e = s.active.entries[at.idx]!
    out.checked = flip(e, at, editing, when)
    if (!out.checked || editing) return
    // A set logged while paused (#976): you are back, and so is the clock.
    if (isPaused(s.active)) resumeWorkout(s.active)
    if (!quiet) {
      beep(was.sound, 1040, 0.12)
      vibrate(30)
    }
    // The unit that owns the ticked set, not the marked one. Since !92 the marker no longer
    // follows a finished exercise, and any exercise can be worked on, so judging
    // the marker's unit here declared the workout complete after one set elsewhere.
    const units = supersetUnits(A.entries)
    const unitDone = unitOf(units, at.idx).every((ui: number) => !hasOpenSets(ui === at.idx ? e : A.entries[ui]))
    if (unitDone) out.workoutDone = !nextUnfinishedUnit(A.entries, units, at.idx)
    if (hasOpenSets(e)) return
    out.exDone = true
    // topW is captured now; exWeights only at the finish (doFinishWorkout), so a typo you
    // correct before finishing, or a discarded workout, never becomes the remembered best.
    e.topW = bestWeightForEntry(e) || null
  }, true)
  return out
}

/** Ticks or unticks a set, or one side of it, and does what follows from it. */
export function tickSet(flow: Flow, at: TickAt, { quiet = false, when, onFocusProgress }: TickOpts = {}) {
  dropKeyboard()
  const { idx, i, side } = at
  const mode = modeAt(idx)
  const { checked, exDone, workoutDone } = writeTick(at, quiet, when)
  // The set that is counting in, ticked by hand: there is nothing left to count in for.
  const { countIn, stopCountIn } = useUI.getState()
  if (countIn?.owner.idx === idx && countIn.owner.i === i) stopCountIn()
  if (isEditing()) return
  if (checked && !quiet) cheerRecord(idx, i)
  if (workoutDone) workoutCompleteSheet()
  else if (exDone && mode === 'cardio') toast(t('Cardio logged'))
  else if (exDone && mode === 'time') toast(t('Hold logged'))
  if (checked) moveOn(flow, at, mode, onFocusProgress)
  else if (side) restBetweenSides(idx, i, side)
}

// A tap that ticks a set whose weight or reps look mistyped (300 for 30, 8 for 80; see
// lib/typo-check.ts) asks first: what you tick becomes last time, the next target and maybe a
// PR. Fix it leaves the set unticked to correct; Log as typed ticks it. Only a tick by hand in
// a live session: never an untick, a hold's timer, the watch, or a saved workout being edited.
export function tickByHand(flow: Flow, at: TickAt, opts: TickOpts = {}) {
  const odd = oddIn(at)
  if (!odd) return tickSet(flow, at, opts)
  confirmSheet({
    title: t('Is that right?'),
    message: odd,
    confirmText: t('Fix it'),
    cancelText: t('Log as typed'),
    onCancel: () => tickSet(flow, at, opts)
  })
}

// What looks mistyped in the set about to be ticked, in words, or nothing.
function oddIn({ idx, i, side }: TickAt): string {
  // Held against the exercise's own numbers, in its own unit (#657).
  const live = liveState()
  const st = exView(live, live.active?.entries?.[idx]?.id)
  const e = st.active?.entries?.[idx]
  // A row of two sides ticked as one: either side's numbers, not the total of the two.
  const set = e?.sets?.[i]
  const part = side ?? (isSideSet(set) ? 'L' : undefined)
  const row = part ? set?.sides?.[part] : set
  if (isEditing() || !e || !row || row.done || modeAt(idx) !== 'reps') return ''
  const last = lastEntryFor(st, e.id, e.rid)
  const odd = oddValues(row, bestsFor(st.workouts, e.id), {
    unit: st.unit,
    assisted: isAssisted(e.id),
    last: lastRowFor(last?.sets, e.sets, i, part)
  })
  const kg = (v: unknown) => fmtNum(Number(v)) + ' ' + st.unit
  const say = ({ f, typed, ref, low }: { f: string; typed: number; ref: number; low?: boolean }) =>
    f === 'w'
      ? low
        ? t('Weight: {0} is under a third of last time’s {1}.', kg(typed), kg(ref))
        : t('Weight: {0} is more than twice your heaviest, {1}.', kg(typed), kg(ref))
      : low
        ? t('Reps: {0} is under a third of last time’s {1}.', typed, ref)
        : t('Reps: {0} is more than twice your most, {1}.', typed, ref)
  return odd.map(say).join(' ')
}

// Log set from the notification, the Lock Screen or the Home Screen widget names a row, not a
// side: on a per-side row it ticks whichever sides are open (flip, above).
export function tickRow(flow: Flow, idx: number, i: number, opts?: TickOpts) {
  tickSet(flow, { idx, i }, opts)
}
