// The lengths of the countdown before a timed set, as Settings → Workout and an exercise's settings offer them.
import { COUNT_IN_CHOICES } from './auto-holds.ts'
import { fmtRest } from './duration.ts'

/** The choices, with the one that is set among them when it is none of ours (a newer app's). */
export function countInOptions(set?: number): { value: number; label: string }[] {
  const secs = set == null || COUNT_IN_CHOICES.includes(set) ? COUNT_IN_CHOICES : [...COUNT_IN_CHOICES, set]
  return [...secs].sort((a, b) => a - b).map(value => ({ value, label: fmtRest(value) }))
}
