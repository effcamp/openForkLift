// The check-ins of a copy of the profile put in the form this version of the app keeps them in (#487: newDayForm in
// src/packages/db/records.ts), for whatever an earlier version left: the saved copy (store/profile/day-forms.ts), the
// phone's file, a copy kept at a sign-out, a backup.
//
// That is no edit (docs/design/SYNC.md): what the sync knows of a day goes over along with it, hash by hash, so nothing
// is sent for it, and an edit that was not sent yet stays the edit it was, with its time.
import { inNewForm, newDayForm } from './profile-records.ts'
import { hashOf, keyOf, type Change, type Edits, type Known } from './record-sync.ts'

/** What the sync knows of a copy (the store's Recs), as far as it is about its records. */
interface Standing {
  known: Known
  inflight: Change[] | null
  edits?: Edits
}
const daysOf = (S: object) => Object.entries((S as { dayForm?: Record<string, unknown> | null }).dayForm ?? {})

/** A copy with its days in today's form; the very same object when they are. */
export function inNewDays<S extends object>(S: S): S {
  const days = daysOf(S)
  if (days.every(([, day]) => newDayForm(day) === day)) return S
  return { ...S, dayForm: Object.fromEntries(days.map(([d, day]) => [d, newDayForm(day)])) }
}

/** What the sync knows of a copy, once the days of that copy (`was`: as it is without that) are in today's form. */
export function recsInNewDays<R extends Standing>(was: object, r: R): R {
  const next: R = { ...r, known: { ...r.known }, ...(r.edits ? { edits: { ...r.edits } } : {}) }
  for (const [d, day] of daysOf(was)) {
    const now = newDayForm(day)
    if (now === day) continue
    const key = keyOf('day_form', d)
    const h = hashOf(day)
    const k = next.known[key]
    const e = next.edits?.[key]
    if (k?.h === h) next.known[key] = { ...k, h: hashOf(now) }
    if (next.edits && e?.h === h) next.edits[key] = { ...e, h: hashOf(now) }
  }
  // A batch without an answer yet goes again, and what is noted of it has to be what this copy holds.
  const inflight = r.inflight?.map(c => (c.deleted ? c : { ...c, data: inNewForm(c.kind, c.data) })) ?? null
  return { ...next, inflight }
}
