// Adds an exercise after the current unit: the button under the session and the ⋯ menu's Add.
import { sessionHistory } from '@forklift/core/backfill'
import { exerciseNameText } from '@forklift/core/format'
import { freestyleConfig, pickedExerciseConfig, supersetUnits } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import type { Exercise, Routine } from '@forklift/core/model'
import { builtOutOfProgression, buildSessionEntry } from '@forklift/core/session-start'
import { insertionIndexAfterCurrentUnit } from '@forklift/core/supersetFlow'
import { joinSessionNoProg } from '../../../lib/session-noprog.ts'
import { exConfigSheet, exercisePicker } from '../../../sheets.tsx'
import { useCircuit } from '../../../store/useCircuit.ts'
import { useUI } from '../../../store/useUI.ts'
import type { Live } from '../types.ts'
import { liveState, toast, update } from './live.ts'

export function addExercise() {
  const S = liveState()
  const A = S.active
  exercisePicker((ex: Exercise, quick?: boolean) => {
    // A freehand add inherits the current unit's routine (its `rid`) so it lands in that
    // routine's block in a combined session and gets a real prescription; a routine-less
    // freestyle session has no `rid` to inherit. It inherits the block's `noProg` too: an
    // exercise added to a rehab or deload routine's block is kept out of progression like the
    // rest of it, the way a swap or an edit there is — it takes the routine's own numbers and
    // never becomes the baseline the regular sessions progress from. An exercise kept out by
    // hand (its ⋯ menu) is that exercise's own choice for today and is not passed on; a session
    // kept out as a whole (the header ⋮) takes the new one with it (joinSessionNoProg).
    const curEntry = A.entries[A.cur]
    const curRid = curEntry?.rid
    const routine = curRid ? S.routines.find((r: Routine) => r.id === curRid) : null
    const freestyle = !routine
    const noProg = !freestyle && builtOutOfProgression(curEntry, routine)
    // Freestyle has no routine prescription to apply: show the last target in the config
    // sheet and carry its completed rows forward. A planned session uses its configured
    // target when progression is off, while progression-enabled sessions keep their path.
    const seed = freestyle
      ? freestyleConfig(sessionHistory(S), { id: ex.id, ...pickedExerciseConfig(ex.id, undefined, S) })
      : null
    const commit = (cfg: Record<string, unknown>) => {
      update((s: Live) => {
        // A planned session builds the exercise the way its routine would (prescription, reps
        // source, target); freestyle reproduces what you did last time (buildSessionEntry).
        const built = buildSessionEntry(s, ex.id, cfg, routine, curEntry)
        const insertAt = insertionIndexAfterCurrentUnit(
          supersetUnits(s.active.entries),
          s.active.cur,
          s.active.entries.length
        )
        // `addedInSession`: the finish summary offers to keep it in the routine (#592).
        s.active.entries.splice(
          insertAt,
          0,
          joinSessionNoProg(s.active, {
            id: ex.id,
            ...built,
            ...(curRid ? { rid: curRid, place: null, addedInSession: true } : {}),
            ...(noProg ? { noProg: true } : {})
          })
        )
        s.active.cur = insertAt
        useUI.getState().shiftRestOwner(insertAt, 1)
        useCircuit.getState().follow(i => (i >= insertAt ? i + 1 : i))
      })
    }
    // The "+" on a picker row reads as "add this now" — routed through the same detail
    // sheet before, so it added nothing until you'd scrolled past it and found the real
    // button. Quick-add commits with the same default (or, freestyle, last-session) config
    // the sheet would have opened with; tapping the row still opens that sheet for anyone
    // who wants to set sets/reps first.
    if (quick) {
      commit(seed || pickedExerciseConfig(ex.id, undefined, S))
      toast(t('“{0}” added to {1}', exerciseNameText(ex), routine ? routine.name : t('Freestyle')))
    }
    // The confirm names what it changes: this workout, never the routine behind it.
    else
      exConfigSheet(ex, null, commit, null, routine, seed, null, t('Add to this workout'), {
        freestyle: freestyle ? 'add' : false
      })
  })
}
