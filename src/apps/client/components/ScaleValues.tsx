// The values of one weigh-in on the scale, as a compact list, and what became of it, with the buttons that
// change that: on the card (ScaleCard.tsx) and under Settings → Your scale.
import { dateLocale, t } from '@forklift/core/i18n'
import type { ScaleMissing } from '@forklift/core/scale'
import type { WeightUnit } from '@forklift/core/model'
import { fmtDate } from '@forklift/core/format'
import { addDays } from '@forklift/core/time'
import { keepReading, leaveReading, type ShownReading } from '../store/useScale.ts'
import { LB_PER_KG } from '../lib/food-body.ts'
import { dayText } from '../lib/scale-course.ts'
import { num, scaleLines, type Change, type ScaleChange } from '../lib/scale-lines.ts'
import { useToday } from '../lib/today.ts'
import Icon from './Icon.tsx'
import { Button } from './ui.tsx'

/** A mass in the profile's unit: one decimal, two where the scale gives half a tenth (85.35 kg). */
export const scaleWeight = (kg: number, unit: WeightUnit): string =>
  unit === 'lb' ? num(kg * LB_PER_KG, 1, 1) : num(kg, 1, 2)
/** While it still moves: one decimal, so the number does not jump in width. */
export const movingWeight = (kg: number, unit: WeightUnit): string => num(unit === 'lb' ? kg * LB_PER_KG : kg, 1, 1)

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
  if (r.fate === 'light') return t('Too light for a person, so it is not saved.')
  if (missing.length) return t('To see body fat and the rest, fill in {0}.', listed(missing))
  // The person was not known yet when the scale was done (the food setup still on its way).
  if (!r.body) return t('Step on again to see body fat and the rest.')
  if (!r.ohm) return t('The scale measured no resistance, so there is no body fat. Bare, dry feet help.')
  return null
}

/** A small arrow and the difference. The arrow says the direction, so the colour is never the only sign. */
export function ScaleDelta({ change }: { change: Change | null | undefined }) {
  if (!change) return null
  const { up, text, good } = change
  return (
    <span className={'scale-ch' + (good === null ? '' : good ? ' is-good' : ' is-bad')}>
      <Icon name={up ? 'arrowUp' : 'arrowDown'} />
      <span className="vh">{up ? t('up') : t('down')} </span>
      {text}
    </span>
  )
}
/** What the differences are held against: "Since yesterday". */
export function ScaleSince({ change }: { change: ScaleChange | null }) {
  const today = useToday()
  if (!change) return null
  const { d } = change
  return (
    <span className="scale-note">{d === addDays(today, -1) ? t('Since yesterday') : t('Since {0}', dayText(d))}</span>
  )
}

export function ScaleValues({
  reading,
  unit,
  heightCm,
  change
}: {
  reading: ShownReading
  unit: WeightUnit
  heightCm: number | undefined
  change: ScaleChange | null
}) {
  const lines = scaleLines(reading, unit, heightCm)
  if (!lines.length) return null
  return (
    <span className="scale-vals">
      {lines.map(l => (
        <span className="scale-val" key={l.kind}>
          <span>{l.label}</span>
          <b>
            {l.value}
            {l.unit && <i> {l.unit}</i>}
          </b>
          <ScaleDelta change={change?.of[l.kind]} />
        </span>
      ))}
    </span>
  )
}

/** What became of the weigh-in, and what can be done about it. */
export function ScaleFate({ reading }: { reading: ShownReading }) {
  if (reading.fate === 'light') return null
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
