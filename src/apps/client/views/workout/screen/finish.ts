// The ways a session ends early: discarding it, or ticking everything at once.
import { markAllSetsDone } from '@forklift/core/backfill'
import { liveRows } from '@forklift/core/cut-sets'
import { t } from '@forklift/core/i18n'
import type { SetRow, State } from '@forklift/core/model'
import { confirmSheet, workoutCompleteSheet } from '../../../sheets.tsx'
import { useUI } from '../../../store/useUI.ts'
import type { Active, Live, LiveEntry } from '../types.ts'
import type { Flow } from './flow.ts'
import { liveState, toast, update } from './live.ts'
import { doneSets } from './session.ts'

// Ending the session without saving it, from the Finish sheet only. It used to end the header ⋯
// as a red trash too, right where the exercise ⋯ keeps Remove exercise, and after a hard session
// the two got mixed up (#751).
export const discardWorkout = (leave: () => void) =>
  confirmSheet({
    title: t('Discard workout?'),
    message: t('The sets you logged in this session will be lost.'),
    confirmText: t('Discard'),
    danger: true,
    onConfirm: () => {
      update((s: State) => {
        s.active = null
      })
      useUI.getState().stopRest()
      useUI.getState().stopWork()
      leave()
    }
  })

// Logging a past workout (#284): the sets were done days ago, so one tap ticks them all and
// offers the finish, the same sheet the last set of a live session opens. What went
// differently is still edited on the rows before finishing.
export const markAllDone = (flow: Flow) => {
  update((s: Live) => {
    if (s.active) s.active.entries = markAllSetsDone(s.active.entries)
  }, true)
  const fresh = liveState().active
  // Ticked here rather than row by row: without this, unticking and reticking one of them
  // would count as new progress and replay the flow a first tick runs.
  if (fresh) flow.current.marks = fresh.entries.map(doneSets)
  workoutCompleteSheet()
}

export const setsLeft = (entries: LiveEntry[]) =>
  entries.reduce((n: number, e: LiveEntry) => n + liveRows(e).filter((s: SetRow) => !s.done).length, 0)
// The same tick in a live session, for whoever logs after training (Discord "Tick a whole
// day's training in one go"). It asks first, since one stray tap would otherwise tick a whole
// workout, and the toast can put the sets back the way they were. No rest timer starts: the
// sets are ticked in the state, not one by one through the row's tick.
export const askMarkAllDone = (flow: Flow) =>
  confirmSheet({
    title: t('Tick every set?'),
    message: t(
      'The {0} sets still open get ticked as planned. No rest timers start.',
      setsLeft(liveState().active.entries)
    ),
    confirmText: t('Tick them all'),
    onConfirm: () => {
      const { id, entries } = liveState().active
      markAllDone(flow)
      const ticked = JSON.stringify(liveState().active.entries)
      toast(t('Every set ticked'), {
        action: t('Undo'),
        onAction: () => {
          // Moved or changed since: the old list would take that back too, and a running clock would lose its exercises.
          const { active } = liveState() as { active: Active | null }
          if (active?.id === id && JSON.stringify(active.entries) !== ticked) {
            toast(t('The workout moved on meanwhile, so it stays as it is.'))
            return
          }
          update((s: Live) => {
            if (s.active?.id === id) s.active.entries = entries
          })
          flow.current.marks = entries.map(doneSets)
        }
      })
    }
  })
