// One exercise of the open workout as its parts read it: the rows, the menus, the lines above them.
// Worked out once per draw by ExerciseBlock, and handed to each part.
import { exOr } from '@forklift/core/exercises'
import { isPerSide, modeOf } from '@forklift/core/history'
import { exView } from '@forklift/core/ex-unit'
import { sessionGymView } from '../../lib/gym-inventory.ts'
import { workoutControls, type WorkoutControls } from '../../lib/workout-controls.ts'
import { columnsOf, type Columns } from './columns.ts'
import { editsFor, type Edits } from './edits.ts'
import { rowNames, type RowNames } from './names.ts'
import { loadingOf, type Loading } from './plates.ts'
import type { ExCfg, Exercise } from '@forklift/core/model'
import type { BlockProps, Live, LiveEntry } from './types.ts'

export interface Block {
  /** What the screen lets the block do. */
  props: BlockProps
  entryIdx: number
  /**
   * The profile as this exercise sees it (core/ex-unit.ts): in the exercise's own weight unit when it has
   * one (#657), so its rows, steppers, plates, owned weights, "last time" and records all speak that unit.
   * Every change goes through `edit` or the screen's onField, which store it in the profile's unit.
   */
  S: Live
  entry: LiveEntry
  ex: Exercise
  cfg: ExCfg & { id: string }
  mode: string
  /** Rep work logged per side (issue #60): each row is an L and an R with its own weight, reps and tick. */
  perSide: boolean
  /** Which of the optional control groups this profile wants on screen (Settings → Workout controls). */
  controls: WorkoutControls
  columns: Columns
  loading: Loading
  names: RowNames
  edit: Edits
}

/** Null once the exercise it is for is gone. */
export function blockOf(live: Live, props: BlockProps): Block | null {
  const { entryIdx } = props
  const S = exView(sessionGymView(live), live.active.entries[entryIdx]?.id)
  const entry = S.active.entries[entryIdx]
  if (!entry) return null
  const cfg = { ...entry.target, id: entry.id }
  const ex = exOr(entry.id)
  const mode = modeOf(cfg)
  const perSide = mode === 'reps' && isPerSide(cfg)
  return {
    props,
    entryIdx,
    S,
    entry,
    ex,
    cfg,
    mode,
    perSide,
    controls: workoutControls(S),
    columns: columnsOf({ S, entry, ex, cfg, mode }),
    loading: loadingOf(S, entry, ex, cfg, { perSide, on: mode === 'reps' && !props.editing }),
    names: rowNames(S.active.entries, entry, entryIdx, !!(props.compact || props.listed)),
    edit: editsFor(S, entry, entryIdx)
  }
}
