// Remove a whole exercise from the session. The confirmation always asks first; in a
// superset it asks WHICH exercise of the group to remove.
import { exOr } from '@forklift/core/exercises'
import { exerciseNameText } from '@forklift/core/format'
import { exerciseNameClass, exerciseNameFor, t } from '@forklift/core/i18n'
import type { SetRow } from '@forklift/core/model'
import Icon from '../../../components/Icon.tsx'
import { confirmSheet } from '../../../sheets.tsx'
import { onTheClock } from '../../../store/useCircuit.ts'
import { useUI } from '../../../store/useUI.ts'
import { liveState } from './live.ts'
import { removeActiveExercise } from './rows.ts'

export function confirmRemoveExercise(idx: number) {
  const e = liveState().active.entries[idx]
  if (!e) return
  if (onTheClock(idx)) {
    useUI.getState().toast(t('End the circuit first, then remove it.'))
    return
  }
  const hasDone = (e.sets || []).some((s: SetRow) => s.done)
  confirmSheet({
    title: t('Remove {0}?', exerciseNameText(exOr(e.id))),
    message: hasDone
      ? t('The sets you logged for this exercise in this session will be lost.')
      : t('This removes the exercise from your current session.'),
    confirmText: t('Remove'),
    danger: true,
    onConfirm: () => removeActiveExercise(idx)
  })
}

/** From the buttons under the list, which act on the current unit. */
export function removeExerciseSheet(unit: readonly number[], cur: number) {
  if (unit.length <= 1) return confirmRemoveExercise(cur)
  const { entries } = liveState().active
  useUI.getState().openSheet((close: () => void) => (
    <div>
      <h3>{t('Remove exercise')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Which exercise in this superset do you want to remove?')}
      </div>
      <div className="list">
        {unit.map((idx: number) => (
          <div
            key={idx}
            className="item"
            onClick={() => {
              close()
              confirmRemoveExercise(idx)
            }}
          >
            <div className="grow">
              <div className={`tt ${exerciseNameClass(exOr(entries[idx]!.id))}`}>
                {exerciseNameFor(exOr(entries[idx]!.id))}
              </div>
            </div>
            <Icon name="chevronRight" />
          </div>
        ))}
      </div>
    </div>
  ))
}
