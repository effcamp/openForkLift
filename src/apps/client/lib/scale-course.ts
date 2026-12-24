// The values of a scale as Stats shows them: their names and order, their numbers in the profile's unit, and what the app
// says about a change (the rule itself: core/scale-course.ts).
import { scaleCourses, type CourseChange, type CourseKind, type CoursePoint } from '@forklift/core/scale-course'
import type { SaidWith, WeighInLog } from '@forklift/core/scale-log'
import { fmtDate, fmtNum, todayISO } from '@forklift/core/format'
import { t, tn } from '@forklift/core/i18n'
import type { ISODate, WeightUnit } from '@forklift/core/model'
import type { Reading } from '@forklift/core/weigh-ins'
import { noonOf } from '@forklift/core/time'
import { LB_PER_KG } from '@forklift/core/units'

/** The list of the page, in its order. */
export const SHOWN = ['weight', 'fat', 'muscle', 'lean', 'water', 'bone', 'bmr', 'bmi', 'visceral', 'ohm'] as const
export type ShownKind = (typeof SHOWN)[number]

const LABEL: Record<ShownKind, () => string> = {
  weight: () => t('Weight'),
  fat: () => t('Body fat'),
  muscle: () => t('Muscle'),
  lean: () => t('Lean mass'),
  water: () => t('Body water'),
  bone: () => t('Bone mass'),
  bmr: () => t('Resting energy'),
  bmi: () => t('BMI'),
  visceral: () => t('Visceral fat'),
  ohm: () => t('Resistance')
}
export const courseLabel = (kind: ShownKind): string => LABEL[kind]()

const UNIT: Partial<Record<CourseKind, string>> = {
  fat: '%',
  muscle: '%',
  bmr: 'kcal',
  ohm: 'Ω',
  bmi: '',
  visceral: ''
}
/** The unit a value is shown in; a mass has the profile's. */
export const courseUnit = (kind: CourseKind, unit: WeightUnit): string => UNIT[kind] ?? unit
/** A value as kept (masses in kg) in the unit it is shown in. */
export const inUnit = (kind: CourseKind, v: number, unit: WeightUnit): number =>
  UNIT[kind] === undefined && unit === 'lb' ? v * LB_PER_KG : v
const rounded = (kind: CourseKind, v: number): number =>
  kind === 'bmr' || kind === 'ohm' ? Math.round(v) : Math.round(v * 10) / 10

/** "21.3 %" */
export function courseText(kind: CourseKind, v: number, unit: WeightUnit): string {
  const u = courseUnit(kind, unit)
  return fmtNum(rounded(kind, inUnit(kind, v, unit))) + (u ? ' ' + u : '')
}
/** How large a difference is: "0.8 points", "1.2 kg". Of a percentage, points: 1 % less of 20 % could be 19.8 %. */
export function sizeText(kind: CourseKind, size: number, unit: WeightUnit): string {
  return courseUnit(kind, unit) === '%'
    ? tn('{0} point', '{0} points', rounded(kind, size), fmtNum(rounded(kind, size)))
    : courseText(kind, size, unit)
}
/** A day, with its year when that is not this one. */
export const dayText = (d: ISODate): string => fmtDate(d, true, d.slice(0, 4) !== todayISO().slice(0, 4))
/** A change in a few words; null when there is nothing to compare with yet. `since` names the day too. */
export function changeText(kind: CourseKind, c: CourseChange | null, unit: WeightUnit, since = false): string | null {
  if (!c) return null
  if (c.beyond === null) return t('Not enough to tell')
  const what = c.beyond ? (c.delta < 0 ? '−' : '+') + sizeText(kind, Math.abs(c.delta), unit) : t('About the same')
  return since ? t('{0} since {1}', what, dayText(c.from.d)) : what
}

/** A course as chart points, in the unit shown: each day's value, and the trend. */
export function chartPoints(kind: CourseKind, course: readonly CoursePoint[], unit: WeightUnit) {
  const at = (p: CoursePoint, v: number) => ({ t: noonOf(p.d), d: p.d, y: inUnit(kind, v, unit) })
  return {
    values: course.map(p => {
      const q = at(p, p.v)
      return { ...q, y: rounded(kind, q.y) }
    }),
    trend: course.map(p => ({ ...at(p, p.trend), part: p.ours ? 1 : 0 }))
  }
}

/**
 * Whether these days are of two sources, whose formulas differ: which one the latest is from, and the day from which all are
 * of that one, where one took over from the other for good (null where they take turns).
 */
export function twoSources(course: readonly CoursePoint[]): { ours: boolean; since: ISODate | null } | null {
  const ours = course.at(-1)?.ours
  if (ours === undefined || course.every(p => p.ours === ours)) return null
  const at = course.findIndex(p => p.ours === ours)
  return { ours, since: course.slice(at).every(p => p.ours === ours) ? (course[at]?.d ?? null) : null }
}
/** What the health hub is called on the phone its values came from. */
export const hubName = (bodyComp: WeighInLog['bodyComp']): string =>
  Object.values(bodyComp ?? {}).some(v => v?.src === 'ah') ? 'Apple Health' : 'Health Connect'

/** What the row in Body measurements says of it, or null when there is no scale: "Body fat 21.3 %, muscle 43.1 %". */
export function scaleGlance(log: WeighInLog): string | null {
  const { fat, muscle } = scaleCourses(log, ['fat', 'muscle'])
  const now = (c: CoursePoint[] | undefined, kind: CourseKind) => {
    const last = c?.at(-1)
    return last && courseText(kind, last.trend, 'kg')
  }
  const [f, m] = [now(fat, 'fat'), now(muscle, 'muscle')]
  if (f && m) return t('Body fat {0}, muscle {1}', f, m)
  if (f) return t('Body fat {0}', f)
  if (m) return t('Muscle {0}', m)
  return Object.keys(scaleCourses(log)).length ? '' : null
}

/** One value of a weigh-in: "24.1 %", and the same in kg or lb or as a share of the weight, where it has one. */
export interface SaidLine {
  kind: ShownKind
  value: string
  beside?: string
}
/** All a scale said with one weigh-in, in the order of the page, and the BMI, which follows from the weight. */
export function saidLines(
  r: Pick<Reading, 'w' | 'seen'>,
  { values }: SaidWith,
  unit: WeightUnit,
  heightCm: number | undefined
): SaidLine[] {
  const kg = r.seen?.kg ?? r.w / inUnit('weight', 1, unit)
  const besides: { [K in ShownKind]?: (v: number) => string } = {
    fat: v => courseText('fatKg', (kg * v) / 100, unit),
    muscle: v => courseText('weight', (kg * v) / 100, unit),
    water: v => courseText('fat', (v / kg) * 100, unit)
  }
  // Not the scale's, but ours: of the weight as it counts, also when that was corrected since.
  const bmi = heightCm ? r.w / inUnit('weight', 1, unit) / (heightCm / 100) ** 2 : undefined
  return SHOWN.flatMap(kind => {
    const v = kind === 'weight' ? undefined : kind === 'bmi' ? bmi : values[kind]
    if (v === undefined) return []
    const beside = besides[kind]?.(v)
    return [{ kind, value: courseText(kind, v, unit), ...(beside ? { beside } : {}) }]
  })
}
/** Which of it came through the health hub, called `name`, in a sentence; null when none did. */
export function saidBy({ values, hub }: SaidWith, name: string): string | null {
  if (!hub.length) return null
  if (hub.length === Object.keys(values).length) return t('Values from {0}.', name)
  return t('From {0}: {1}.', name, hub.map(courseLabel).join(', '))
}
