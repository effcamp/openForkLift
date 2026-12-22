import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { EffortRow } from '../components/EffortRow.tsx'
import { Button } from '../components/ui.tsx'
import type { SetRef } from '../lib/rest-effort.ts'
import { finishWorkout } from './FinishWorkout.tsx'
import { ui } from './shared.ts'

/* Drop-set drops and rest-pause bursts are edited inline on the set row itself (Workout.tsx) —
   no sheet, no timer. A planned exercise (see the "Intensifier" config below) arrives with them
   already computed via applyIntensifierPlan; an unplanned straight set can still grow one live
   by tapping "+ Drop"/"+ Burst", which appends with the same suggested-next-value math. */

// Shown when the last exercise's last set is checked — finish, or keep going. `last`: that set, which has no rest
// to be rated under.
function WorkoutComplete({ last, close }: { last?: SetRef; close: () => void }) {
  return (
    <div style={{ textAlign: 'center', padding: '8px 0' }}>
      <div style={{ fontSize: '2.75rem', display: 'flex', justifyContent: 'center', color: 'var(--acc-ink)' }}>
        <Icon name="checkCircle" />
      </div>
      <h3 style={{ margin: '8px 0' }}>{t("That's the whole workout!")}</h3>
      <div className="muted small" style={{ marginBottom: 16 }}>
        {t('All exercises done. Nice work! Finish up, or add another one if you’ve got more in you.')}
      </div>
      {last && <EffortRow set={last} />}
      <Button
        variant="primary"
        icon="flag"
        onClick={() => {
          close()
          finishWorkout()
        }}
      >
        {t('Finish workout')}
      </Button>
      <div style={{ height: 8 }} />
      <Button
        onClick={() => {
          close()
          useUI.getState().toast(t('Keep going: tap “+ Add exercise” below'))
        }}
      >
        {t('Continue workout')}
      </Button>
    </div>
  )
}
export const workoutCompleteSheet = (last?: SetRef) =>
  ui().openSheet(close => <WorkoutComplete last={last} close={close} />, { kind: 'center' })
