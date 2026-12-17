// What the modes share: reading their numbers, and a timed station's own length.
import type { CircuitField, ModeField, Station } from '../types.ts'

/** A whole number from saved data, within its range; `fallback` for anything that is not a number. */
export function clampInt(v: unknown, { min, max, fallback }: Pick<ModeField, 'min' | 'max' | 'fallback'>): number {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback
}

/** A mode's numbers from a saved config. */
export function readFields<K extends CircuitField>(
  fields: Record<K, ModeField>,
  raw: Readonly<Record<string, unknown>>
): Record<K, number> {
  const out = {} as Record<K, number>
  for (const key of Object.keys(fields) as K[]) out[key] = clampInt(raw[key], fields[key])
  return out
}

/** How long a timed station runs, or null for one that ends when you tap Done. */
export const ownTime = (s: Station | undefined): number | null => (s?.mode === 'time' && s.sec > 0 ? s.sec : null)
