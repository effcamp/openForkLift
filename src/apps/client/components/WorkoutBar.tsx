// The way back to the workout you stepped away from (issue #336): above the tabs on every page, with
// its name and running time. The workout screen itself has no tabs and no such bar (App.tsx). A past
// workout being edited or logged after the fact has no clock to run.
import { useEffect } from 'react'
import { leave } from '../lib/unsaved.ts'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { t } from '@forklift/core/i18n'
import Elapsed from './Elapsed.tsx'
import Icon from './Icon.tsx'

export default function WorkoutBar() {
  const nav = useNavigate()
  const active = useStore(s => s.S.active)
  const on = !!active
  // the room it needs: what floats above the tabs moves up for it (index.css --run)
  useEffect(() => {
    document.body.classList.toggle('workout-on', on)
    return () => document.body.classList.remove('workout-on')
  }, [on])
  if (!active) return null
  const name = active.name || t('Workout')
  const running = !active.editingWorkoutId && !active.backfill && (active.start ?? 0) > 0
  return (
    <button
      type="button"
      id="workout-bar"
      aria-label={running ? t('Resume {0}', name) : t('Edit {0}', name)}
      onClick={() => leave(() => void nav('/workout'))}
    >
      <Icon name={running ? 'play' : 'pencil'} />
      <span className="workout-bar-n">{name}</span>
      {running ? (
        <span className="workout-bar-t">
          <Elapsed start={active.start ?? 0} pausedAt={active.pausedAt} />
        </span>
      ) : (
        <span className="workout-bar-t">{t('Edit')}</span>
      )}
      <Icon name="chevronRight" className="chev" />
    </button>
  )
}
