// Tape measurements: the kinds people track, and two numbers worth showing next to them.
export const MEASURE_KINDS = ['waist', 'hips', 'chest', 'neck', 'arm', 'thigh', 'bodyFat'] as const
export type MeasureKind = (typeof MEASURE_KINDS)[number]

export const CM_PER_IN = 2.54

/**
 * Body fat from a tape (U.S. Navy method, Hodgdon and Beckett 1984), in percent. Men need neck and
 * waist, women also hips; all in cm. Good to about 3 to 4 points, which is why the app calls it an
 * estimate and lets a measured value win. Null when the numbers cannot give a sensible answer.
 */
export function navyBodyFat(
  sex: 'male' | 'female' | 'other' | undefined,
  heightCm: number | undefined,
  m: { neck?: number; waist?: number; hips?: number }
): number | null {
  if (!heightCm || !m.neck || !m.waist || (sex !== 'male' && sex !== 'female')) return null
  let pct: number
  if (sex === 'male') {
    if (m.waist - m.neck <= 0) return null
    pct = 495 / (1.0324 - 0.19077 * Math.log10(m.waist - m.neck) + 0.15456 * Math.log10(heightCm)) - 450
  } else {
    if (!m.hips || m.waist + m.hips - m.neck <= 0) return null
    pct = 495 / (1.29579 - 0.35004 * Math.log10(m.waist + m.hips - m.neck) + 0.221 * Math.log10(heightCm)) - 450
  }
  return pct >= 2 && pct <= 60 ? Math.round(pct * 10) / 10 : null
}

/** Waist divided by height; under 0.5 is the usual "keep it below half your height" line. */
export function waistToHeight(waistCm: number | undefined, heightCm: number | undefined): number | null {
  if (!waistCm || !heightCm) return null
  return Math.round((waistCm / heightCm) * 100) / 100
}
