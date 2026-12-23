// The values of a body besides its weight, as the profile keeps them (S.bodyComp, `k`): the one list of
// their names, units and what a body can have. They come from a scale of ours (scale-log.ts), from openScale,
// or from the phone's health hub, which knows only the first five (the app's lib/health-read.ts).
//
// Masses are in kg whatever unit the profile is in, so switching kg and lb leaves them alone.

export type BodyKind = 'fat' | 'lean' | 'bone' | 'water' | 'bmr' | 'muscle' | 'visceral' | 'ohm'

interface BodyValue {
  /** % of the weight, kg, kcal a day, ohm, or a rating without a unit. */
  unit: '%' | 'kg' | 'kcal' | 'ohm' | ''
  /** Outside this it is another person's profile or a scale's hiccup. */
  from: number
  to: number
}

export const BODY_VALUES: Readonly<Record<BodyKind, BodyValue>> = {
  fat: { unit: '%', from: 2, to: 75 },
  lean: { unit: 'kg', from: 15, to: 200 },
  bone: { unit: 'kg', from: 0.3, to: 10 },
  water: { unit: 'kg', from: 10, to: 120 },
  bmr: { unit: 'kcal', from: 500, to: 5000 },
  // Of the weight, as openScale and the formulas have it.
  muscle: { unit: '%', from: 5, to: 90 },
  // A maker's own rating, usually 1 to 59.
  visceral: { unit: '', from: 0.5, to: 60 },
  // The body's resistance as measured, so that the others can be worked out again.
  ohm: { unit: 'ohm', from: 50, to: 5000 }
}
export const BODY_KINDS = Object.keys(BODY_VALUES) as BodyKind[]
export const isBodyKind = (k: unknown): k is BodyKind => typeof k === 'string' && Object.hasOwn(BODY_VALUES, k)

/** Some of the values, each in the unit above. One that is not known is not there. */
export type BodyValues = Partial<Record<BodyKind, number>>

/** A value as it is kept, two places; null when a body can't have it. */
export function bodyValue(kind: BodyKind, v: unknown): number | null {
  const { from, to } = BODY_VALUES[kind]
  const n = Number(v)
  return v != null && n >= from && n <= to ? Math.round(n * 100) / 100 : null
}
