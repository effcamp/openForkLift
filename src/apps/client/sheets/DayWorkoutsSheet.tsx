import { fmtDate } from '@forklift/core/format'
import type { Workout } from '@forklift/core/model'
import { workoutDetailSheet } from './WorkoutDetailSheet.tsx'
import { WorkoutRow } from './WorkoutRow.tsx'
import { ui } from './shared.ts'

/* ============================ calendar ============================ */
/** What was trained on a day: the workout, or the list to pick from when there were several. */
export function dayWorkoutsSheet(iso: string, list: Workout[]) {
  const [only, second] = list
  if (only && !second) {
    workoutDetailSheet(only)
    return
  }
  ui().openSheet(close => (
    <>
      <h3>{fmtDate(iso, true)}</h3>
      <div className="list">
        {list.map(w => (
          <WorkoutRow
            key={w.id}
            w={w}
            onClick={() => {
              close()
              workoutDetailSheet(w)
            }}
          />
        ))}
      </div>
    </>
  ))
}
