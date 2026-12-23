// The values of one weigh-in on the scale, as a compact list, and what became of it, with the buttons that
// change that: on the card (ScaleCard.tsx) and under Settings → Your scale.
import { dateLocale, t } from '@forklift/core/i18n'
import type { ScaleMissing } from '@forklift/core/scale'
import type { WeightUnit } from '@forklift/core/model'
import { fmtDate } from '@forklift/core/format'
import { keepReading, leaveReading, type ShownReading } from '../store/useScale.ts'
import { LB_PER_KG } from '../lib/food-body.ts'
import Icon from './Icon.tsx'
import { Button } from './ui.tsx'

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
export function scaleNote(r: ShownReading, missing: ScaleMissing[], unit: WeightUnit): string | null {
  if (r.fate === 'asked')
    return r.before
      ? t(
          'Far from your last weigh-in, {0} on {1}.',
          scaleWeight(Math.round(r.before.kg * 10) / 10, unit) + ' ' + unit,
          fmtDate(r.before.d, true)
        )
      : t('There is no earlier weigh-in to tell by.')
  if (r.fate === 'left') return null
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

/** What became of the weigh-in, and what can be done about it. */
export function ScaleFate({ reading }: { reading: ShownReading }) {
  if (reading.fate === 'tryout') return null
  if (reading.fate === 'asked')
    return (
      <div className="scale-fate asks">
        <b>{t('Is this you?')}</b>
        <Button size="sm" onClick={leaveReading}>
          {t('No')}
        </Button>
        <Button size="sm" variant="primary" onClick={keepReading}>
          {t('Yes, save it')}
        </Button>
      </div>
    )
  const saved = reading.fate === 'saved'
  return (
    <div className="scale-fate">
      <b className={saved ? 'is-saved' : undefined}>
        {saved && <Icon name="check" />}
        {saved ? t('Saved') : reading.fate === 'failed' ? t('Could not save it') : t('Not saved')}
      </b>
      <Button size="sm" onClick={saved ? leaveReading : keepReading}>
        {saved ? t('Undo') : reading.fate === 'failed' ? t('Try again') : t('Save it')}
      </Button>
    </div>
  )
}
