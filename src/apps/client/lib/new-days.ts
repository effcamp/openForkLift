// The check-ins of a copy of the profile put in the form this version of the app keeps them in (#487: newDayForm in
// src/packages/db/records.ts), for whatever an earlier version left: the saved copy (store/profile/loading.ts), a copy
// kept at a sign-out, a backup.
// That is no edit (docs/design/SYNC.md), so nothing is sent for it.
import { newDayForm } from './profile-records.ts'

const daysOf = (S: object) => Object.entries((S as { dayForm?: Record<string, unknown> | null }).dayForm ?? {})

/** A copy with its days in today's form; the very same object when they are. */
export function inNewDays<S extends object>(S: S): S {
  const days = daysOf(S)
  if (days.every(([, day]) => newDayForm(day) === day)) return S
  return { ...S, dayForm: Object.fromEntries(days.map(([d, day]) => [d, newDayForm(day)])) }
}
