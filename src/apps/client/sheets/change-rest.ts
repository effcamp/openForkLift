// What is left of the running workout, made different for today (ShortWorkout.tsx, EasyWorkout.tsx), with an Undo.
import { hasOpenSets } from '@forklift/core/cut-sets'
import { t } from '@forklift/core/i18n'
import type { Entry, Workout } from '@forklift/core/model'
import type { Run } from '../lib/circuit.ts'
import { useCircuit } from '../store/useCircuit.ts'
import { useUI } from '../store/useUI.ts'
import { S, toast, ui, update } from './shared.ts'

/** The circuit that ran last, or true, and said so, while one runs: its clock knows its stations from the start. */
export function runInTheWay(): Run | null | true {
  const { run } = useCircuit.getState()
  if (!run || run.ended) return run
  toast(t('End the circuit first.'))
  return true
}

/** The marks a workout carries once it was changed. */
type Marks = Pick<Workout, 'short' | 'easy'>

function mark(active: Workout, { short, easy }: Marks): void {
  if (short) active.short = short
  else delete active.short
  if (easy) active.easy = easy
  else delete active.easy
}

/**
 * Puts `entries` in the place of `active`'s, and says `done()` with an Undo. A set ticked or changed meanwhile, by the
 * lock screen or another device, wins: then nothing changes, and the Undo takes nothing back.
 */
export function changeRest(active: Workout, { entries, ...marks }: { entries: Entry[] } & Marks, done: () => string) {
  const { entries: before, cur, short, easy } = active
  const stands = (A: Workout | null | undefined, as: Entry[]): boolean =>
    A?.id === active.id && JSON.stringify(A.entries) === JSON.stringify(as)
  if (!stands(S().active, before)) {
    toast(t('The workout moved on meanwhile. Try again.'))
    return
  }
  const counting = !!useUI.getState().countIn
  useUI.getState().stopCountIn()
  useUI.getState().stopWork()
  update(s => {
    if (!s.active) return
    s.active.entries = entries
    mark(s.active, { short, easy, ...marks })
    // On to the next exercise with something left, or back to the first one.
    const open = entries.flatMap((e, i) => (hasOpenSets(e) ? [i] : []))
    const at = cur ?? 0
    s.active.cur = open.find(i => i >= at) ?? open[0] ?? at
  })
  useUI.getState().rebookRest()
  if (counting) useUI.getState().autoAfterRest()
  ui().toast(done(), {
    action: t('Undo'),
    onAction: () => {
      if (!stands(S().active, entries)) {
        toast(t('The workout moved on meanwhile, so it stays as it is.'))
        return
      }
      update(s => {
        if (!s.active) return
        s.active.entries = before
        s.active.cur = cur ?? 0
        mark(s.active, { short, easy })
      })
      useUI.getState().rebookRest()
    }
  })
}
