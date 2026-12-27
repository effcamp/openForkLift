// Timed sets: a hold that runs on the work timer, writes what was held to its row and ticks it.
import { isOpen } from '@forklift/core/cut-sets'
import { exOr } from '@forklift/core/exercises'
import { exerciseNameText } from '@forklift/core/format'
import { modeOf } from '@forklift/core/history'
import { SWITCH_SIDES_SEC } from '@forklift/core/rest-in-unit'
import { useEffect } from 'react'
import { autoHoldsFor, countInSecFor, forecastHolds, holdPlanSec, nextAutoHold } from '../../../lib/auto-holds.ts'
import { unlock } from '../../../lib/sound.ts'
import { type AutoOwner, type RestTimer, useUI } from '../../../store/useUI.ts'
import type { FocusProgress, Live, LiveEntry } from '../types.ts'
import { mutEntry } from './entry-edits.ts'
import type { Flow } from './flow.ts'
import { isEditing, liveState, update } from './live.ts'
import { takeHold, trackHold } from './rows.ts'
import { dropKeyboard, tickSet } from './tick.ts'

/** The row a running hold belongs to. */
interface Owner {
  idx: number
  i: number
  id?: string
  current?: boolean
}

/** How a hold ended: displaced by a rest, with its own chime, and when if that was a while ago. */
interface HoldEnd {
  abandoned?: boolean
  chimed?: boolean
  endedAt?: number | null
}

// A timed set is held, not typed. The work timer records what was actually held — an early
// finish logs 0:38 of a 0:45 target rather than crediting the full prescription — and then
// checks the set off through the normal path, so rest, supersets and the finish prompt all
// behave exactly as they do for a reps set.
// Tapping play counts in first (#630), for as long as Settings or the exercise says
// (lib/auto-holds.ts countInSecFor); with no countdown the clock starts at once. A second tap while it
// counts changes nothing, and goes on with a paused one.
export function startTimed(flow: Flow, idx: number, i: number, onFocusProgress?: FocusProgress) {
  if (isEditing()) return
  const S = liveState()
  const e = S.active.entries[idx]!
  // This tap may be the only one before the hold's countdown beeps (a timed first exercise):
  // get the audio context running while it still counts as a gesture (iOS, #152).
  unlock(S.sound)
  const countIn = countInSecFor(S, e.target)
  if (!countIn) return runHold(flow, idx, i, { onFocusProgress })
  const ui = useUI.getState()
  const now = ui.countIn
  if (now?.owner.idx === idx && now.owner.i === i) return ui.resumeCountIn()
  // The value being typed in the row is in before the count-in looks whether a field has the keyboard.
  dropKeyboard()
  ui.abandonWork()
  ui.stopRest()
  const plan = holdPlanSec(e.sets[i])
  ui.startCountIn(
    { idx, i, id: e.id, plan, countIn, label: exerciseNameText(exOr(e.id)), current: true },
    { byHand: !autoHoldsFor(S, e.target), start: (owner, at) => startCounted(flow, owner, at, onFocusProgress) }
  )
}

// A count-in is over: its hold starts, from when it ended. Only the set it counted in for, while it
// is still that one and still open.
function startCounted(flow: Flow, owner: AutoOwner, startedAt: number, onFocusProgress?: FocusProgress) {
  const en = liveState().active?.entries?.[owner.idx]
  if (!en?.sets?.[owner.i] || en.id !== owner.id || !timedAt(owner.idx) || !isOpen(en, owner.i)) return
  if (useUI.getState().work) return
  runHold(flow, owner.idx, owner.i, { startedAt, onFocusProgress })
}

/** What a hold is started with: when it began, if that was a while ago (a phone that was locked). */
interface HoldStart {
  startedAt?: number
  onFocusProgress?: FocusProgress | undefined
}

function runHold(flow: Flow, idx: number, i: number, { startedAt, onFocusProgress }: HoldStart) {
  const S = liveState()
  const e = S.active.entries[idx]!
  // How long to hold: the row's own seconds, unless it is carrying a plan from a hold that was
  // displaced before it finished. `sec` on a timed row is both the plan and the log, so writing
  // what a part-held set managed would otherwise become the next hold's target — 3 seconds of a
  // 30 second plank, and every hold after it is 3 seconds. planSec keeps the plan aside until
  // the row is held to the end, ticked, or given a duration you typed yourself, and it never
  // reaches S.workouts (core/finish-workout.ts).
  const plan = holdPlanSec(e.sets[i])
  const owner = { idx, i }
  // A hold of an exercise whose holds run themselves gets the chain's controls on its bar, also
  // when it was started by hand: after it the chain carries on by itself.
  const auto = autoHoldsFor(S, e.target)
  useUI
    .getState()
    .startWork(
      plan,
      exerciseNameText(exOr(e.id)),
      holdDone(flow, owner, plan, onFocusProgress),
      { idx, i, id: e.id, countIn: countInSecFor(S, e.target) },
      { startedAt: startedAt ?? null, auto }
    )
  // After startWork: a hold it displaced has already written its seconds to its own row.
  trackHold(owner)
}

// Holds that run themselves (lib/auto-holds.ts). A hold that ran out while the phone was locked
// is heard of late: its set is logged at the time it ended and its rest started then, so the
// rest is as far along as it would have been. With no rest after it, the next hold counts in.
function afterHold(idx: number, i: number, restBefore: RestTimer | null, endedAt: number | null) {
  const late = endedAt && Date.now() - endedAt > 1000 ? endedAt : null
  if (late)
    mutEntry(idx, (en: LiveEntry) => {
      if (en.sets[i]?.done) en.sets[i].at = late
    })
  const rest = useUI.getState().timer
  if (rest && rest !== restBefore && !rest.ready && !rest.paused) {
    if (late) useUI.getState().backdateRest?.(late)
    return
  }
  useUI.getState().autoAfterHold?.(late || Date.now())
}

// What a hold hands back to its row: on its end, its Done, or a rest displacing it. Also bound
// again to a hold restored after a reload (useUI.bindWork, below).
const holdDone =
  (flow: Flow, owner: Owner, plan: number, onFocusProgress?: FocusProgress) =>
  (elapsed: number, { abandoned = false, chimed = false, endedAt = null }: HoldEnd = {}) => {
    const { idx } = owner
    // The row may have moved while the hold ran (a set copied or removed above it): write to
    // where it is now (rows.ts).
    const i = takeHold(owner)
    // Gone when the exercise was changed from a hold to reps with fewer sets while it ran.
    if (!liveState().active?.entries[idx]?.sets[i]) return
    if (abandoned) return keepPartHeld(idx, i, elapsed, plan)
    mutEntry(idx, (en: LiveEntry) => {
      const row = en.sets[i]!
      row.sec = elapsed
      delete row.planSec
    })
    const restBefore = useUI.getState().timer
    if (!liveState().active.entries[idx]!.sets[i]!.done) tickSet(flow, { idx, i }, { quiet: chimed, onFocusProgress })
    afterHold(idx, i, restBefore, endedAt)
  }
// A hold a rest displaced (useUI.abandonWork: a set ticked on another row, or another
// exercise) keeps its seconds and nothing else. It is not a finish: the row stays unticked
// and starts no rest, because the rest that displaced the hold is already counting down,
// and the plan it was held against is put aside so the row still knows what it is asking for.
// A row ticked by hand while its hold ran comes through here too: the tick starts the rest
// that displaces the hold, so the hand-back lands on a row that is already ticked. It
// still wants the seconds (that is what was held, not the target), but a finished row has
// no use for a plan set aside.
const keepPartHeld = (idx: number, i: number, elapsed: number, plan: number) =>
  mutEntry(idx, (en: LiveEntry) => {
    const row = en.sets[i]!
    if (row.planSec == null && !row.done) row.planSec = plan
    row.sec = elapsed
  })

const timedAt = (idx: number) => {
  const en = liveState().active?.entries?.[idx]
  return !!en && modeOf({ ...en.target, id: en.id }) === 'time'
}

/** What holds that run themselves need from this screen (store/useUI.ts bindAuto): the next hold that starts
 *  by itself, the move to its exercise, its start, and the holds after it for the locked phone. */
export function useHolds(flow: Flow) {
  useEffect(
    () =>
      useUI.getState().bindAuto?.({
        peek: () => {
          const next = nextAutoHold(liveState(), timedAt)
          return next && { ...next, label: exerciseNameText(exOr(next.id)) }
        },
        focus: (owner: Owner) => {
          if (owner.current) return
          update((s: Live) => {
            if (s.active && s.active.entries?.[owner.idx]?.id === owner.id) s.active.cur = owner.idx
          })
        },
        startHold: (owner, startedAt) => startCounted(flow, owner, startedAt),
        forecast: (owner: Owner) =>
          forecastHolds(liveState(), owner, { isTimed: timedAt, switchSec: SWITCH_SIDES_SEC }),
        stop: () =>
          update((s: Live) => {
            if (s.active) s.active.autoHoldsOff = true
          })
      }),
    [flow]
  )
  // A hold that came back from a reload has no handler yet: this screen gives it its own.
  useEffect(() => {
    useUI.getState().bindWork?.((wk: { owner: Owner; total: number }) => {
      // From here on it is tracked like a hold started on this screen, so a set copied or
      // removed above it moves it along.
      const owner = { idx: wk.owner.idx, i: wk.owner.i }
      trackHold(owner)
      return holdDone(flow, owner, wk.total)
    })
  }, [flow])
}
