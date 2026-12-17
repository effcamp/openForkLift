import { useNavigate } from 'react-router-dom'
import { t } from '@forklift/core/i18n'
import { workoutDetailSheet, WorkoutRow } from '../../sheets.tsx'
import { Button } from '../../components/ui.tsx'
import type { Workout } from '@forklift/core/model'

// Recent workouts on Overview: three, then History has them all.
const RECENT_ROWS = 3
export function RecentWorkouts({ logged }: { logged: Workout[] }) {
  const nav = useNavigate()
  const recent = [...logged].reverse().slice(0, RECENT_ROWS)
  return (
    <div>
      <div className="row between stats-list-h">
        <h4 className="sec" style={{ margin: 0 }}>
          {t('Recent workouts')}
        </h4>
        <Button size="sm" variant="ghost" trailingIcon="chevronRight" onClick={() => void nav('/history')}>
          {t('All')} {logged.length}
        </Button>
      </div>
      <div className="list">
        {recent.map((w: Workout) => (
          <WorkoutRow key={w.id} w={w} tour={undefined} onClick={() => workoutDetailSheet(w)} />
        ))}
      </div>
    </div>
  )
}
