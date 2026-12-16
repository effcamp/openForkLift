import { chooseFixedWeek } from '@forklift/core/rotation'
import { t } from '@forklift/core/i18n'
import type { State } from '@forklift/core/model'
import { confirmSheet } from '../sheets.tsx'
import { useStore } from '../store/useStore.ts'

/** Plans by weekday again (Plan and Settings offer it). With a loop running (`looping`) it asks first. */
export function backToFixedWeek(looping: boolean): void {
  const go = () =>
    useStore.getState().update((s: State) => {
      chooseFixedWeek(s)
    })
  if (!looping) return go()
  confirmSheet({
    title: t('Back to a fixed week?'),
    message: t('The loop stops. Your weekdays stay as they are, and the loop is saved for later.'),
    confirmText: t('Use Fixed Week'),
    onConfirm: go
  })
}
