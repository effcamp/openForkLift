// What the food and weight card and its screen say, in words and in the units shown. The numbers are
// the server's (nutrition's lib/food-weight.ts): it decides whether food and scale agree.
import { t, tn } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import type { FoodWeight, FoodWeightDay, PairWeek, Verdict } from '@forklift/contract/food/types'
import { kgToUnit, type WeightUnit } from './food-body.ts'
import { energyText } from './food-labels.ts'

/** A change of weight with its sign: "+0.3 kg", "−1.2 lb", "0 kg". */
export function changeText(kg: number, unit: WeightUnit): string {
  const v = kgToUnit(kg, unit)
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmtNum(Math.abs(v))} ${unit}`
}

/** The answer in one sentence, and what it rests on. */
export interface Answer {
  title: string
  text: string
}

const TITLE: Record<Verdict['kind'], () => string> = {
  agree: () => t('Your food matches your scale'),
  roughly: () => t('Your food roughly matches your scale'),
  apart: () => t('Your food does not match your scale')
}

function verdictText(v: Verdict, unit: WeightUnit): string {
  const base = t(
    'You ate about {0} a day and burn about {1}. That should change your weight by {2} a week, and it changed by {3}.',
    energyText(v.eaten),
    energyText(v.burn),
    changeText(v.expectedKg, unit),
    changeText(v.changeKg, unit)
  )
  if (v.kind !== 'apart') return base
  const why =
    v.gapKcal > 0
      ? t(
          'That is as if you ate about {0} a day more than you logged. Oil, drinks, bites and guessed portions are the usual reasons, or you moved less.',
          energyText(v.gapKcal)
        )
      : t(
          'That is as if you ate about {0} a day less than you logged. Portions logged too large are the usual reason, or you moved more.',
          energyText(-v.gapKcal)
        )
  return `${base} ${why}`
}

function waitText(d: FoodWeight): string {
  const { reason, weeks } = d.wait ?? { reason: 'early', weeks: null }
  if (reason === 'early')
    return weeks
      ? tn(
          'Keep logging and weighing in, and in about {0} week this also says whether your food matches your scale.',
          'Keep logging and weighing in, and in about {0} weeks this also says whether your food matches your scale.',
          weeks
        )
      : t('Keep logging and weighing in, and later this also says whether your food matches your scale.')
  const why =
    reason === 'gaps'
      ? t('Too few of the last four weeks have enough full days and weigh-ins to compare with your scale.')
      : t('You changed how much you eat, and that moves water first, so your scale says little for now.')
  return weeks
    ? `${why} ${tn('It can compare again in about {0} week.', 'It can compare again in about {0} weeks.', weeks)}`
    : why
}

/** Does my food match my scale? Or what is missing to tell. */
export function answerOf(d: FoodWeight, unit: WeightUnit): Answer {
  if (d.verdict) return { title: TITLE[d.verdict.kind](), text: verdictText(d.verdict, unit) }
  if (d.ready) return { title: t('You burn about {0} a day', energyText(d.burn)), text: waitText(d) }
  const days = d.missing?.days
  return {
    title: t('Not enough data yet'),
    text:
      days === undefined
        ? t(
            'Log every meal and weigh in most days. First this shows what you burn, then whether your food matches your scale.'
          )
        : tn(
            'Log every meal and weigh in for about {0} more day, and this shows what you burn. About two months in, it says whether your food matches your scale.',
            'Log every meal and weigh in for about {0} more days, and this shows what you burn. About two months in, it says whether your food matches your scale.',
            days
          )
  }
}

/** Where the scale's body fat is going, or null without enough readings. */
export function fatText(d: FoodWeight): string | null {
  const f = d.fat
  if (!f) return null
  const pct = fmtNum(Math.abs(f.changePct))
  return f.direction === 'steady'
    ? t('Body fat is steady at about {0} %.', fmtNum(f.nowPct))
    : f.direction === 'down'
      ? t('Body fat is going down: {0} points in four weeks, to about {1} %.', pct, fmtNum(f.nowPct))
      : t('Body fat is going up: {0} points in four weeks, to about {1} %.', pct, fmtNum(f.nowPct))
}

/** Why a week is not compared, or null when it is. */
export function weekNote(w: PairWeek): string | null {
  if (!w.done) return t('Still running')
  if (!w.counts) return t('Not compared: {0} full days, {1} weigh-ins', w.fullDays, w.weighIns)
  if (w.settling) return t('Not compared: eating changed, water moves first')
  if (w.expectedKg === null) return t('Not compared: what you burn was not known yet')
  return null
}

/** Why a day with something logged is left out of the averages. */
export function leftOutText(d: FoodWeightDay): string {
  return d.open.length
    ? t('Nothing in {0}', d.open.join(', '))
    : t('Very little logged, a meal you don’t remember, or a food without its energy')
}
/** The days with something logged that are left out, newest first. */
export const leftOut = (days: readonly FoodWeightDay[]): FoodWeightDay[] =>
  days.filter(d => d.kcal !== null && !d.full).reverse()
