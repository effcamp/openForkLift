import { useStore } from '../../store/useStore.ts'
import { useWorkouts } from '../../store/gym-records.ts'
import { workoutDay } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import { calendarSheet, dayOverrideSheet, workoutDetailSheet } from '../../sheets.tsx'
import Heatmap from '../../components/Heatmap.tsx'
import type { State, Workout } from '@forklift/core/model'

/** The year by day. `logS` is the whole log, `S` without what is kept out of the statistics. */
export function ActivityCard({ S, logS }: { S: State; logS: State }) {
  const logged = useWorkouts()
  return (
    <div className="card">
      <h2>{t('Activity (last 12 months)')}</h2>
      <Heatmap
        S={S.heatmapMetric === 'vol' ? S : logS}
        metric={S.heatmapMetric === 'vol' ? 'vol' : 'time'}
        onMetricChange={metric =>
          useStore.getState().update((s: State) => {
            s.heatmapMetric = metric
          })
        }
        onDay={iso => {
          const ws = logged.filter((w: Workout) => workoutDay(w) === iso)
          if (ws.length === 1) workoutDetailSheet(ws[0]!)
          else if (ws.length) calendarSheet(iso)
          else dayOverrideSheet(iso)
        }}
      />
    </div>
  )
}
