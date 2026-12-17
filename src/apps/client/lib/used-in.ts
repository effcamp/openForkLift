import { t, tn } from '@forklift/core/i18n'

/** "Used in Bench A, Squat B." beside a switch, so nobody wonders what turning it off would touch. */
export function usedIn(routines: readonly { name: string }[]): string {
  const names = routines.map(r => r.name)
  if (!names.length) return ''
  if (names.length <= 3) return t('Used in {0}.', names.join(', '))
  return tn('Used in {0} routine.', 'Used in {0} routines.', names.length)
}
