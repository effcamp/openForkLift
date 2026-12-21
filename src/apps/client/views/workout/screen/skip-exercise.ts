// Skipping an exercise of the running workout (#475): one tap, no question, with an Undo. It stays in the
// list with its rows as they are, marked `skipped` (core/cut-sets.ts), and a tap brings it back.
import { hasOpenSets, isSkipped } from '@forklift/core/cut-sets'
import { exOr } from '@forklift/core/exercises'
import { exerciseNameText } from '@forklift/core/format'
import { supersetUnits, unitOf } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import { markerAfterSkip } from '@forklift/core/supersetFlow'
import { useCircuit } from '../../../store/useCircuit.ts'
import { useUI } from '../../../store/useUI.ts'
import type { Active, Live } from '../types.ts'
import type { Flow } from './flow.ts'
import { liveState, toast, update } from './live.ts'
import { stopHoldOf } from './rows.ts'

// The timers that were about the exercise stop. The rest you are in goes on: it leads into the next
// exercise now, unless nothing is left or it was the pause before this exercise's other side.
function stopTimers(idx: number, workLeft: boolean) {
  const ui = useUI.getState()
  stopHoldOf(idx)
  if (ui.countIn?.owner?.idx === idx) ui.stopCountIn()
  const rest = ui.timer
  if (!rest) return
  if (!workLeft || (rest.kind === 'switch' && rest.forIdx === idx)) ui.stopRest()
  else ui.rebookRest()
}

/** Whether exercise `idx` can be skipped: in a session being done, with a set still open. */
export const canSkip = (A: Active, idx: number) => !A.editingWorkoutId && hasOpenSets(A.entries[idx])

export function skipExercise(flow: Flow, idx: number) {
  const A = liveState().active
  const entry = A.entries[idx]
  if (!entry || !canSkip(A, idx)) return
  // The clock of a circuit knows its stations from the start.
  const run = useCircuit.getState().run
  if (run && !run.ended && run.unit.includes(idx)) {
    toast(t('End the circuit first, then skip it.'))
    return
  }
  const { id: activeId, cur: was } = A
  update((s: Live) => {
    const { active } = s
    const now = active.entries[idx]
    if (now) now.skipped = true
    // A past workout's marker stays put, as it does after a tick.
    if (active.backfill) return
    const units = supersetUnits(active.entries)
    const cur = markerAfterSkip(active.entries, units, idx, active.cur)
    if (!unitOf(units, idx).includes(cur)) flow.current.reveal = active.cur !== cur
    active.cur = cur
  }, true)
  stopTimers(idx, liveState().active.entries.some(hasOpenSets))
  toast(t('{0} skipped', exerciseNameText(exOr(entry.id))), {
    action: t('Undo'),
    onAction: () => undoSkip({ activeId, idx, id: entry.id, cur: was })
  })
}

// The exercise may have moved since: then it is found by its id, and the marker stays where it is.
function undoSkip({ activeId, idx, id, cur }: { activeId: Active['id']; idx: number; id: string; cur: number }) {
  update((s: Live) => {
    const A = s.active as Active | null
    if (!A || A.id !== activeId) return
    const still = A.entries[idx]?.id === id && isSkipped(A.entries[idx])
    const entry = still ? A.entries[idx] : A.entries.find(e => e.id === id && isSkipped(e))
    if (!entry) return
    delete entry.skipped
    if (still && cur < A.entries.length) A.cur = cur
  }, true)
  useUI.getState().rebookRest()
}

/** Brings a skipped exercise back with its sets as they were. It becomes the current one only when the
 *  current one has nothing left to do. */
export const bringBack = (idx: number) => {
  update((s: Live) => {
    const { active } = s
    const entry = active.entries[idx]
    if (!entry) return
    const busy = unitOf(supersetUnits(active.entries), active.cur).some(i => hasOpenSets(active.entries[i]))
    delete entry.skipped
    if (!busy && !active.backfill && hasOpenSets(entry)) active.cur = idx
  }, true)
  useUI.getState().rebookRest()
}
