import { fmtDate } from '@forklift/core/format'
import type { Workout } from '@forklift/core/model'
import { useStore } from '../store/useStore.ts'
import { ActivityRow, activitySheet } from '../components/ActivitySheet.tsx'
import { activitiesOn } from '../lib/activities.ts'
import { workoutDetailSheet } from './WorkoutDetailSheet.tsx'
import { WorkoutRow } from './WorkoutRow.tsx'
import { ui } from './shared.ts'

function DayActivities({ iso }: { iso: string }) {
  const S = useStore(s => s.S)
  return activitiesOn(S, iso).map(a => <ActivityRow key={a.id} a={a} showDate={false} />)
}

/* ============================ calendar ============================ */
/**
 * What was done on a day: the workout, or the list to pick from when there were several. `withActivities`: the day's
 * walks and other activities count too.
 */
export function dayWorkoutsSheet(iso: string, list: Workout[], withActivities = false) {
  const [only, second] = list
  const acts = withActivities ? activitiesOn(useStore.getState().S, iso) : []
  const [act, another] = acts
  if (only && !second && !act) {
    workoutDetailSheet(only)
    return
  }
  if (act && !another && !only) {
    activitySheet({ id: act.id })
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
        {act && <DayActivities iso={iso} />}
      </div>
    </>
  ))
}
