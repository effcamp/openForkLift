import { t } from '@forklift/core/i18n'
import type { LocalExtras } from '@forklift/core/sync-merge'
import { confirmSheet } from './ConfirmSheet.tsx'

// "1 workouts and 1 weigh-ins" read wrong: a count of one takes the singular, per noun. Four
// whole sentences rather than two spliced counts, so every language keeps its own word order.
export function addDeviceDataMessage(workouts: number, weighIns: number) {
  const one = (n: number) => Number(n) === 1
  return one(workouts)
    ? one(weighIns)
      ? t(
          '{0} workout and {1} weigh-in were logged on this device while signed out. Add them to your profile, or keep the profile exactly as it is on the server.',
          workouts,
          weighIns
        )
      : t(
          '{0} workout and {1} weigh-ins were logged on this device while signed out. Add them to your profile, or keep the profile exactly as it is on the server.',
          workouts,
          weighIns
        )
    : one(weighIns)
      ? t(
          '{0} workouts and {1} weigh-in were logged on this device while signed out. Add them to your profile, or keep the profile exactly as it is on the server.',
          workouts,
          weighIns
        )
      : t(
          '{0} workouts and {1} weigh-ins were logged on this device while signed out. Add them to your profile, or keep the profile exactly as it is on the server.',
          workouts,
          weighIns
        )
}
// Sign-in found workouts on this device that the profile does not have (logged while signed
// out). The profile is the truth — settings and plan come from the server either way — the
// question is only whether these entries are added to it or dropped. Resolves true to add.
// Routines and the rest of a plan made here while signed out: asked about as well (they come along
// with "Add them"), in their own words when there is nothing else.
export function addDeviceSetupMessage(routines: number | undefined) {
  const n = Number(routines) || 0
  return n === 0
    ? t(
        'Your plan, notes or gym cards on this device were set up while signed out. Add them to your profile, or keep the profile exactly as it is on the server.'
      )
    : n === 1
      ? t(
          '{0} routine was made on this device while signed out. Add it to your profile, or keep the profile exactly as it is on the server.',
          n
        )
      : t(
          '{0} routines were made on this device while signed out. Add them to your profile, or keep the profile exactly as it is on the server.',
          n
        )
}
export function askAddDeviceData(extras: LocalExtras): Promise<boolean> {
  const logged = extras.workouts || extras.bodyweight || extras.customEx
  return new Promise(resolve =>
    confirmSheet({
      title: logged ? t("Add this device's workouts to your profile?") : t("Add this device's plan to your profile?"),
      message: logged
        ? addDeviceDataMessage(extras.workouts, extras.bodyweight)
        : addDeviceSetupMessage(extras.routines),
      confirmText: t('Add them'),
      cancelText: t('Keep profile as is'),
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
      locked: true
    })
  )
}
