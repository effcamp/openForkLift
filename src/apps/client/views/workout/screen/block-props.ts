// What the buttons of one exercise's card do. The actions address the entry itself, so the "more" menu of
// a superset member acts on that member, not on whatever the marker happens to point at.
import type { Side } from '@forklift/core/workout-model'
import { canMoveActiveWorkoutEntry } from '../../../lib/active-workout-order.ts'
import { swapActiveWorkoutExercise, swapActiveWorkoutToBackup } from '../../../sheets.tsx'
import type { BlockProps, FocusProgress } from '../types.ts'
import { addSet, addWarmup, removeSet, setField } from './entry-edits.ts'
import { openExerciseRest, openProgressionSettings } from './entry-settings.ts'
import type { Flow } from './flow.ts'
import { startTimed } from './holds.ts'
import { keepWarmupsFor, keptAsWeights, routineKeepsOut, routineUpdateFor, setNoProg } from './keep-in-routine.ts'
import { moveUnitAt } from './moves.ts'
import { confirmRemoveExercise } from './remove-exercise.tsx'
import { copyActiveSet, deleteActiveSet } from './rows.ts'
import type { Session } from './session.ts'
import { canSkip, skipExercise } from './skip-exercise.ts'
import { supersetItems } from './supersets.ts'
import { tickByHand } from './tick.ts'

export const blockProps = (w: Session, flow: Flow, idx: number, busy: boolean): BlockProps => ({
  entryIdx: idx,
  editing: w.editing,
  busy,
  onToggle: (i: number, onFocusProgress?: FocusProgress) => tickByHand(flow, { idx, i }, { onFocusProgress }),
  onToggleSide: (i: number, side: Side, onFocusProgress?: FocusProgress) =>
    tickByHand(flow, { idx, i, side }, { onFocusProgress }),
  onStartTimed: (i: number, onFocusProgress?: FocusProgress) => startTimed(flow, idx, i, onFocusProgress),
  onField: (i: number, f: string, v: unknown) => setField(idx, i, f, v),
  onAddSet: () => addSet(idx),
  onRemoveSet: () => removeSet(idx),
  onAddWarmup: () => addWarmup(idx),
  // The set-number menu's Remove and the swipe both go through deleteActiveSet, Undo and all.
  onRemoveSetAt: (i: number) => deleteActiveSet(idx, i, { editing: w.editing }),
  onCopySetAt: (i: number) => copyActiveSet(idx, i),
  onKeepWarmups: keepWarmupsFor(w, idx),
  keptAsWeights: keptAsWeights(w, idx),
  routineUpdate: routineUpdateFor(w, idx),
  onNoProg: routineKeepsOut(w.S, w.A.entries[idx]!) ? null : (on: boolean) => setNoProg(idx, on),
  onProgressionSettings: w.editing ? null : () => openProgressionSettings(idx),
  onRest: w.editing ? null : () => openExerciseRest(idx),
  onSkip: canSkip(w.A, idx) ? () => skipExercise(flow, idx) : null,
  onSwap: () => swapActiveWorkoutExercise(idx),
  onSwapBackup: (id: string) => swapActiveWorkoutToBackup(idx, id),
  supersetItems: () => supersetItems(flow, idx),
  onMoveUp: () => moveUnitAt(flow, idx, -1, true),
  onMoveDown: () => moveUnitAt(flow, idx, 1, true),
  canMoveUp: canMoveActiveWorkoutEntry(w.A, idx, -1),
  canMoveDown: canMoveActiveWorkoutEntry(w.A, idx, 1),
  onRemoveExercise: () => confirmRemoveExercise(idx)
})
