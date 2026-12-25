// The values of one weigh-in as the scale's card lists them, and how each differs from the weigh-in before it (#621).
//
// A difference is that of the two numbers as they are shown, each on its day, so it never contradicts them. The day before is
// the one the app takes everywhere (core/scale-log.ts dayBefore), and a weigh-in is only held against an earlier day,
// so never against itself.
import { useMemo } from 'react'
import { towardsTarget, weightMoved } from '@forklift/core/bodyweight'
import { fmtNum } from '@forklift/core/format'
import { dateLocale, t } from '@forklift/core/i18n'
import type { ISODate, WeightUnit } from '@forklift/core/model'
import { dayBefore, dayOfWeighIn, scaleValues, type DayBefore, type WeighInLog } from '@forklift/core/scale-log'
import { useStore } from '../store/useStore.ts'
import type { ShownReading } from '../store/useScale.ts'
import { inUnit } from './scale-course.ts'
import { useScalePerson } from './scale-person.ts'

export const num = (v: number, least: number, most: number): string =>
  v.toLocaleString(dateLocale(), { minimumFractionDigits: least, maximumFractionDigits: most })
const roundTo = (v: number, digits: number): number => Math.round(v * 10 ** digits) / 10 ** digits

type LineKind = 'fat' | 'water' | 'muscle' | 'bone' | 'lean' | 'bmi' | 'bmr' | 'ohm'
/** Masses in kg, the water in %. */
type Values = { [K in LineKind]?: number | undefined }

/** Decimals: at least and at most. No unit: the profile's, of a mass. */
const LINES: readonly { kind: LineKind; label: () => string; least: number; most: number; unit?: string }[] = [
  { kind: 'fat', label: () => t('Body fat'), least: 1, most: 1, unit: '%' },
  { kind: 'water', label: () => t('Body water'), least: 1, most: 1, unit: '%' },
  { kind: 'muscle', label: () => t('Muscle'), least: 1, most: 1, unit: '%' },
  { kind: 'bone', label: () => t('Bone mass'), least: 1, most: 1 },
  { kind: 'lean', label: () => t('Lean mass'), least: 1, most: 1 },
  { kind: 'bmi', label: () => t('BMI'), least: 1, most: 1, unit: '' },
  { kind: 'bmr', label: () => t('Resting energy'), least: 0, most: 0, unit: 'kcal' },
  { kind: 'ohm', label: () => t('Resistance'), least: 0, most: 1, unit: 'Ω' }
]

/** A weight in tenths of the profile's unit, as the log keeps it. */
const logged = (kg: number, unit: WeightUnit): number => roundTo(inUnit('weight', kg, unit), 1)
/** Of the weight that counts and the height as it is now, as for one weigh-in in All weigh-ins (scale-course.ts saidLines). */
const bmiOf = (w: number, unit: WeightUnit, heightCm: number | undefined): number | undefined =>
  heightCm ? w / inUnit('weight', 1, unit) / (heightCm / 100) ** 2 : undefined

/** As they are kept, so that this shows the same number as Stats does later. */
function valuesOf(r: ShownReading, unit: WeightUnit, heightCm: number | undefined): Values {
  const kept = scaleValues(r)
  const { water } = kept
  return {
    ...r.body,
    ...kept,
    ...(r.body?.bmi === undefined ? {} : { bmi: bmiOf(logged(r.kg, unit), unit, heightCm) ?? r.body.bmi }),
    ...(water === undefined ? { water: r.body?.water } : { water: (water / r.kg) * 100 }),
    ohm: r.ohm || undefined
  }
}

export interface Line {
  kind: LineKind
  label: string
  value: string
  unit: string
  /** The number in `value`. */
  n: number
}
function linesOf(values: Values, unit: WeightUnit): Line[] {
  return LINES.flatMap(({ kind, label, least, most, unit: own }) => {
    const v = values[kind]
    if (v === undefined) return []
    const n = roundTo(own === undefined ? inUnit('weight', v, unit) : v, most)
    return [{ kind, label: label(), value: num(n, least, most), unit: own ?? unit, n }]
  })
}
export const scaleLines = (r: ShownReading, unit: WeightUnit, heightCm: number | undefined): Line[] =>
  linesOf(valuesOf(r, unit, heightCm), unit)

export interface Change {
  up: boolean
  /** "0.3 lb"; of a percentage and the BMI only the number. */
  text: string
  /** Whether it goes where the person wants it to; null where a direction means nothing. */
  good: boolean | null
}
export interface ScaleChange {
  /** The day it is held against. */
  d: ISODate
  weight: Change | null
  of: { [K in LineKind]?: Change }
}
const change = (delta: number, unit: string, good: boolean | null): Change => ({
  up: delta > 0,
  text: fmtNum(Math.abs(delta)) + (unit && unit !== '%' ? ' ' + unit : ''),
  good
})

const beforeValues = (b: DayBefore, unit: WeightUnit, heightCm: number | undefined): Values => ({
  ...b.values,
  water: b.waterPct,
  bmi: bmiOf(b.w, unit, heightCm)
})

/** What is about the person: the log, the unit, the target weight and the height. */
export interface ChangeFor extends WeighInLog {
  targetW?: number | null
  heightCm?: number | undefined
}
/** How a saved weigh-in differs from the last day before its own. Null when there is none, or nothing differs. */
export function scaleChange(r: ShownReading, log: ChangeFor): ScaleChange | null {
  // While it is a question, or taken back, it may be somebody else's.
  if (r.fate !== 'saved' && r.fate !== 'failed') return null
  const before = dayBefore(log, dayOfWeighIn(log, { t: r.at, kg: r.kg }))
  if (!before) return null
  const unit = log.unit === 'lb' ? 'lb' : 'kg'
  const w = logged(r.kg, unit)
  const moved = weightMoved(w, before.w)
  const goodIf = (kind: LineKind, delta: number): boolean | null => {
    if (kind === 'bmi') return towardsTarget(delta, w, log.targetW)
    if (kind === 'fat') return delta < 0
    return kind === 'muscle' || kind === 'lean' ? delta > 0 : null
  }
  const was = new Map(linesOf(beforeValues(before, unit, log.heightCm), unit).map(l => [l.kind, l.n]))
  const of: ScaleChange['of'] = {}
  for (const l of scaleLines(r, unit, log.heightCm)) {
    const delta = roundTo(l.n - (was.get(l.kind) ?? l.n), 1)
    if (delta) of[l.kind] = change(delta, l.unit, goodIf(l.kind, delta))
  }
  const weight = moved ? change(moved, unit, towardsTarget(moved, w, log.targetW)) : null
  return weight || Object.keys(of).length ? { d: before.d, weight, of } : null
}

/** The same for the weigh-in that is shown, and the height both go by. */
export function useScaleChange(r: ShownReading | null): { change: ScaleChange | null; heightCm: number | undefined } {
  const S = useStore(s => s.S)
  const { person } = useScalePerson()
  const heightCm = person?.heightCm ?? (Number(S.heightCm) > 0 ? Number(S.heightCm) : undefined)
  const change = useMemo(() => r && scaleChange(r, { ...S, heightCm }), [r, S, heightCm])
  return { change, heightCm }
}
