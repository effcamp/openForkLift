import { type Workout } from '@forklift/core/model'
import { isEasy, leavesNoTrace, withOpenSetsCut } from '@forklift/core/cut-sets'
import { useCircuit } from '../store/useCircuit.ts'
import { useStore } from '../store/useStore.ts'
import { editGymRecords } from '../store/gym-records.ts'
import { useUI } from '../store/useUI.ts'
import { EXIDX, beatsWeight, isCustomEx } from '@forklift/core/exercises'
import { bestWeightForEntry, workoutVolume, setsDoneActive, setUnitsTotal } from '@forklift/core/history'
import { beep } from '../lib/sound.ts'
import { t, tn } from '@forklift/core/i18n'
import { nav } from '../lib/nav.ts'
import { applyProgramAdvances, withoutAdvances } from '../lib/circuit.ts'
import { markUsed } from '@forklift/core/session-targets'
import { isGymSplit, brandAt } from '@forklift/core/gym-split'
import { exerciseMuscleSnapshot } from '@forklift/core/muscles'
import { sessionPrs, buildCompletedWorkout, sessionEnd } from '@forklift/core/finish-workout'
import { reopenRecord, saveReopen, readReopen, applyReopen } from '../lib/forgotten-workout.ts'
import { fulfilPlan, refillAfter, restartOnRedo } from '@forklift/core/rotation'
import { routineAdditions } from '../lib/session-routines.ts'
import { uid } from '@forklift/core/format'
import { backfillEnd, completeBackfill } from '@forklift/core/backfill'
import { rebuildPrHistory } from '@forklift/core/workout-date'
import { hasCompletedWork } from '@forklift/core/workout-model'
import { confirmSheet } from './ConfirmSheet.tsx'
import { saveWorkoutEdits } from './EditedWorkout.tsx'
import { FinishSummary } from './FinishSummary.tsx'
import { menuSheet } from './MenuSheet.tsx'
import { S, snd, ui, toast } from './shared.ts'

export function finishWorkout() {
  if (S().active?.editingWorkoutId) {
    saveWorkoutEdits()
    return
  }
  const A = S().active
  if (!A) return
  const done = setsDoneActive(A)
  const total = setUnitsTotal(A.entries)
  if (!done) {
    confirmSheet({
      title: t('Nothing logged yet'),
      message: t('You haven’t checked off any sets. Finish the workout anyway?'),
      confirmText: t('Finish anyway'),
      onConfirm: doFinishWorkout
    })
    return
  }
  if (done < total) {
    menuSheet({ title: t('Finish early?'), subtitle: uncheckedText(total - done), items: earlyWaysOut() })
    return
  }
  doFinishWorkout()
}
const uncheckedText = (left: number) =>
  tn('{0} set still unchecked. Finish the workout now?', '{0} sets still unchecked. Finish the workout now?', left)
// With sets still open there are two ways to save (#475): as it stands, where an unchecked set is a missed
// one, or with those sets cut (core/cut-sets.ts), for whoever ran out of time. In an easy workout nothing is missed.
const earlyWaysOut = () => {
  const cut = () => doFinishWorkout({ cutOpen: true })
  if (isEasy(S().active))
    return [
      { icon: 'flag', accent: true, label: t('Finish and save'), sub: t('Nothing counts as missed'), onClick: cut }
    ]
  return [
    {
      icon: 'flag',
      accent: true,
      label: t('Finish and save'),
      sub: t('Unchecked sets count as missed'),
      onClick: doFinishWorkout
    },
    {
      icon: 'timer',
      accent: true,
      label: t('Ran out of time'),
      sub: t('Cuts what is left and saves. Nothing counts as missed'),
      onClick: cut
    }
  ]
}
// The workout screen's Finish pill (v1.3.11): one sheet with both ways out, Finish and save or
// Discard. It says what finishWorkout's confirm would have said about sets still unchecked, so
// the save needs no second question. `onDiscard` is the screen's own discard, with its confirm.
// The editor of a saved workout still saves at once.
export function finishWorkoutSheet({ onDiscard }: { onDiscard?: () => void } = {}) {
  if (S().active?.editingWorkoutId) {
    saveWorkoutEdits()
    return
  }
  const A = S().active
  if (!A) return
  const done = setsDoneActive(A)
  const total = setUnitsTotal(A.entries)
  menuSheet({
    title: !done ? t('Nothing logged yet') : done < total ? t('Finish early?') : t('Finish workout?'),
    subtitle: !done
      ? t('You haven’t checked off any sets. Finish the workout anyway?')
      : done < total
        ? uncheckedText(total - done)
        : null,
    sections: [
      {
        items:
          done > 0 && done < total
            ? earlyWaysOut()
            : [{ icon: 'flag', accent: true, label: t('Finish and save'), onClick: doFinishWorkout }]
      },
      { items: [onDiscard && { icon: 'trash', danger: true, label: t('Discard workout'), onClick: onDiscard }] }
    ]
  })
}
// Finish and save without a question, exactly as the Finish and save button does.
// `end` and `auto` (lib/forgotten-workout.ts): a workout that ended by itself is saved ending at
// its last set plus the usual rest, marked as such, and can be reopened for 24 hours.
/** How a finish that did not come from the phone's own button ended (see finishWorkoutNow). */
export interface FinishOpts {
  end?: number
  auto?: string | false
  /** The sets still open are cut rather than missed. */
  cutOpen?: boolean
}
// A click event, when it arrives as the argument of an onClick, is not FinishOpts.
export const finishWorkoutNow = (opts?: unknown) =>
  doFinishWorkout(opts && typeof opts === 'object' && !('nativeEvent' in opts && opts.nativeEvent) ? opts : undefined)
/** Finish tapped on a watch at `at` and heard of later: the workout ended as if Finish had been tapped here at that moment,
    never before its last set. */
function tappedEnd(A: Workout, at: number) {
  const lastTick = Math.max(
    0,
    ...(A.entries || [])
      .flatMap(e => e.sets || [])
      .map(x => (x && x.done && typeof x.at === 'number' && Number.isFinite(x.at) ? x.at : 0))
  )
  return Math.max(Number(A.start) || 0, lastTick, Math.min(Date.now(), at))
}
function doFinishWorkout({ end: endAt, auto, cutOpen }: FinishOpts = {}) {
  // Before the circuit below takes its unfinished rounds away: they are cut too.
  if (cutOpen)
    useStore.getState().update(s => {
      if (s.active) s.active.entries = withOpenSetsCut(s.active).entries
    })
  // A circuit's clock still running (store/useCircuit.ts) stops first, so its result is saved too.
  useCircuit.getState().wrapUp()
  const st = S()
  const A = st.active
  if (!A) return
  const past = !!A.backfill
  // A workout logged into the past is held against the history before it, the way an edit of a
  // saved one is (rebuildPrHistory, below): it gains a badge it leads with, and a later session
  // it outdoes loses its own. It used to report none at all while the editor's Save awarded them
  // (QA 1.3.9). The confirmed weights are left alone either way.
  // The decision itself is core/finish-workout.ts sessionPrs, shared with the live trophy.
  const { prs, e1prs } = past ? { prs: [], e1prs: [] } : sessionPrs(st, A.entries)
  const autoEnd =
    !past && auto && Number(endAt) > 0 ? Math.max(Number(A.start) || 0, Math.min(Date.now(), Number(endAt))) : null
  const tappedAt = !past && !auto && Number(endAt) > 0 ? tappedEnd(A, Number(endAt)) : null
  const w = buildCompletedWorkout(A, {
    end: past ? backfillEnd(A) : autoEnd || (tappedAt ? sessionEnd(A, tappedAt) : sessionEnd(A)),
    prs,
    snapshotFor: e => (isCustomEx(EXIDX[e.id]) ? exerciseMuscleSnapshot(EXIDX[e.id]) : null),
    brandFor: id => (isGymSplit(st, id) ? brandAt(st, id, A.gym?.id) : '')
  })
  // A workout with its id is in the history already (a backup brought in while it ran): two workouts, not one.
  if (st.workouts.some(x => x.id === w.id)) w.id = uid()
  w.vol = workoutVolume(w)
  // A run/walk session's step up its ladder was only noted when the run ended (store/useCircuit.ts);
  // it is taken below, with the save, and the saved workout does not carry it.
  if (Array.isArray(w.circuits)) w.circuits = withoutAdvances(w.circuits)
  // Ended by itself: said on the summary and in History, and Reopen kept here for 24 hours.
  if (autoEnd) {
    w.autoEnded = 'idle'
    saveReopen(reopenRecord(st, A, w))
  }
  // Read before the session is gone: the summary offers these to their routines (#592).
  const additions = past ? [] : routineAdditions(A, st.routines)
  // The saved workout doesn't keep these. It has the exercises with something logged, in the same order.
  const places = A.entries.filter(e => e.sets.some(hasCompletedWork)).map(e => e.place)
  let shown = w
  editGymRecords(s => {
    if (past) {
      const replaceId = A.backfill!.replaceId
      const replaced = replaceId ? s.workouts.find(x => x.id === replaceId) : null
      const touched = [
        ...new Set([...(replaced?.entries || []), ...w.entries].map(e => e?.id).filter(id => id != null))
      ]
      s.workouts = rebuildPrHistory(completeBackfill(s.workouts, A, w), touched, w)
      shown = s.workouts.find(x => x === w || (w.id != null && x.id === w.id)) || w
      prs.push(...[...(shown.prs || [])])
    } else {
      w.entries.forEach(e => {
        // Made easier for today: the weight you work at is the one from before.
        if (leavesNoTrace(w, e)) return
        const mx = bestWeightForEntry(e)
        const known = (s.exWeights ??= {})
        if (mx > 0 && beatsWeight(e.id, mx, known[e.id]?.w || 0)) known[e.id] = { w: mx, d: w.d }
      })
      s.workouts.push(w)
    }
    // The run/walk ladder moves up now that the session is saved (lib/circuit.ts).
    applyProgramAdvances(s.routines, A.circuits)
    // A session target (#972) is for one workout: this one, now saved, has used it.
    if (!past) s.sessionTargets = markUsed(s.sessionTargets, A.entries, w.id)
    s.active = null
    // A rotation pass this app manages starts its next pass the moment the last session lands
    // (core/rotation.ts). A planner's queue is left alone: it completes and waits for its writer.
    // A session redone first starts the pass over from it.
    // A routine trained before the day it was planned for is done: that day is open again. Not for a correction of
    // a workout that was logged before.
    if (A.backfill?.replaceId == null) fulfilPlan(s, w)
    restartOnRedo(s, w)
    refillAfter(s, w)
  })
  useStore.getState().autoBackupNow()
  useUI.getState().stopRest()
  // A hold still counting (a plank left unchecked, then Finish early) goes with the workout, as
  // on Discard: its bar is app-wide and would chime over the summary, and its callback writes
  // into s.active, which is gone. What it held is not logged, like any set left unchecked.
  useUI.getState().stopWork()
  beep(snd(), 880, 0.15)
  beep(snd(), 1100, 0.15, 0.18)
  beep(snd(), 1320, 0.3, 0.36)
  // The workout is saved: a sheet still open about it (the watch's Finish lands while "That's the
  // whole workout!" shows) would ask to finish it again once the summary closes.
  useUI.getState().closeAll()
  ui().openSheet(close => <FinishSummary {...{ w: shown, prs, e1prs, additions, places, close }} />, {
    kind: 'center',
    locked: true,
    wide: true
  })
}

/**
 * Reopen (lib/forgotten-workout.ts): a workout that ended by itself goes back to running, as it
 * was, within 24 hours and on the device that ended it. False when that is no longer possible.
 */
export function reopenWorkout(wid: string) {
  const rec = readReopen()
  if (!rec || rec.wid !== wid || S().active) {
    if (S().active) toast(t('Finish the workout you’re on first, then reopen this one.'))
    return false
  }
  let ok = false
  editGymRecords(s => {
    ok = applyReopen(s, rec)
  })
  if (!ok) return false
  saveReopen(null)
  useUI.getState().closeAll()
  nav('/workout')
  toast(t('Back in the workout. Pick up where you left off.'))
  return true
}
