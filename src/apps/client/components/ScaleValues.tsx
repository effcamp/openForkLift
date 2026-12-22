// The values of one weigh-in on the scale, as a compact list: on the card (ScaleCard.tsx) and under
// Settings → Your scale.
import { dateLocale, t } from '@forklift/core/i18n'
import type { ScaleMissing } from '@forklift/core/scale'
import type { WeightUnit } from '@forklift/core/model'
import type { ShownReading } from '../store/useScale.ts'
import { LB_PER_KG } from '../lib/food-body.ts'

const num = (v: number, least: number, most: number): string =>
  v.toLocaleString(dateLocale(), { minimumFractionDigits: least, maximumFractionDigits: most })
/** A mass in the profile's unit: one decimal, two where the scale gives half a tenth (85.35 kg). */
export const scaleWeight = (kg: number, unit: WeightUnit): string =>
  unit === 'lb' ? num(kg * LB_PER_KG, 1, 1) : num(kg, 1, 2)
/** While it still moves: one decimal, so the number does not jump in width. */
export const movingWeight = (kg: number, unit: WeightUnit): string => num(unit === 'lb' ? kg * LB_PER_KG : kg, 1, 1)

interface Line {
  label: string
  value: string
  unit: string
}
export function scaleLines(r: ShownReading, unit: WeightUnit): Line[] {
  const b = r.body ?? {}
  const lines: Line[] = []
  const add = (label: string, v: number | undefined, text: (n: number) => string, u: string) => {
    if (v !== undefined) lines.push({ label, value: text(v), unit: u })
  }
  const one = (n: number) => num(n, 1, 1)
  const weight = (n: number) => num(unit === 'lb' ? n * LB_PER_KG : n, 1, 1)
  add(t('Body fat'), b.fat, one, '%')
  add(t('Body water'), b.water, one, '%')
  add(t('Muscle'), b.muscle, one, '%')
  add(t('Bone mass'), b.bone, weight, unit)
  add(t('Lean mass'), b.lean, weight, unit)
  add(t('BMI'), b.bmi, one, '')
  add(t('Resting energy'), b.bmr, n => num(n, 0, 0), 'kcal')
  add(t('Resistance'), r.ohm || undefined, n => num(n, 0, 1), 'Ω')
  return lines
}

const WHAT: Record<ScaleMissing, () => string> = {
  height: () => t('your height'),
  birthYear: () => t('your year of birth'),
  sex: () => t('your sex'),
  calcAs: () => t('the sex to calculate with')
}
/** "your height and your sex" */
const listed = (missing: ScaleMissing[]): string =>
  new Intl.ListFormat(dateLocale(), { type: 'conjunction' }).format(missing.map(m => WHAT[m]()))

/** Why there is no more than this, in one line; null when nothing is missing. */
export function scaleNote(r: ShownReading, missing: ScaleMissing[]): string | null {
  if (!r.mine) return t('Far from your last weigh-in, so this is only the weight.')
  if (missing.length) return t('To see body fat and the rest, fill in {0}.', listed(missing))
  // The person was not known yet when the scale was done (the food setup still on its way).
  if (!r.body) return t('Step on again to see body fat and the rest.')
  if (!r.ohm) return t('The scale measured no resistance, so there is no body fat. Bare, dry feet help.')
  return null
}

export function ScaleValues({ reading, unit }: { reading: ShownReading; unit: WeightUnit }) {
  const lines = scaleLines(reading, unit)
  if (!lines.length) return null
  return (
    <span className="scale-vals">
      {lines.map(l => (
        <span className="scale-val" key={l.label}>
          <span>{l.label}</span>
          <b>
            {l.value}
            {l.unit && <i> {l.unit}</i>}
          </b>
        </span>
      ))}
    </span>
  )
}
