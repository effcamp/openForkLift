// The rules behind the vitamins and minerals report and its good sources (root docs/WAVE3.md step 3,
// area 7), ported from nutrition's nutrients pages. The report itself (averages, references for
// your sex and age, how much of your food states each nutrient) is worked out on the server; these
// decide how the screens group and show it. Pure, with tests beside them.
import { shiftDay } from './food-day.ts'
import type { NutrientReportItem, NutrientStatus } from '@forklift/contract/food/types'

/** The groups of the report, in this order: what needs a look first, the unknown last. */
export const STATUS_ORDER: NutrientStatus[] = ['low', 'high', 'close', 'good', 'unknown']

/** The report's items in their groups, in STATUS_ORDER, leaving out the empty ones. */
export function groupReport(items: NutrientReportItem[]): { status: NutrientStatus; items: NutrientReportItem[] }[] {
  return STATUS_ORDER.map(status => ({ status, items: items.filter(i => i.status === status) })).filter(
    g => g.items.length > 0
  )
}

/**
 * The days the report averages: the last `days` days up to yesterday, since today is not over yet
 * and would pull every average down.
 */
export function reportRange(today: string, days: number): { from: string; to: string } {
  const to = shiftDay(today, -1)
  return { from: shiftDay(to, -(days - 1)), to }
}

/** The full length of the bar: the reference, or the average when it is past a reference that was reached. */
export const barMax = (i: NutrientReportItem): number =>
  i.status === 'good' ? Math.max(i.reference, i.avg) : i.reference

/**
 * Whether the average means anything: with no food that states it and no supplement either, it
 * is unknown, not zero ("0 µg" reads like you ate none).
 */
export const avgKnown = (i: NutrientReportItem): boolean =>
  !(i.status === 'unknown' && i.coverage === 0 && i.avgSupp <= 0)

/** Whether "where to get more" makes sense: not for a ceiling (sodium), not when there is enough. */
export const canFindSources = (i: NutrientReportItem): boolean =>
  !i.limit && (i.status === 'low' || i.status === 'close' || i.status === 'unknown')

/** An amount the way the report shows it: one decimal under 10, whole numbers from there. */
export const roundAmount = (v: number): number => (v < 10 ? Math.round(v * 10) / 10 : Math.round(v))

/** A share of the reference in whole %, 0 without a reference. */
export const pctOf = (v: number, reference: number): number => (reference > 0 ? Math.round((v / reference) * 100) : 0)

/** How much of a nutrient a catalogue food brings per 100 kcal, from its amount and energy per 100 g. */
export const per100kcal = (amount: number, energy: number): number => (energy > 0 ? (amount / energy) * 100 : amount)

/**
 * Your own references after setting one: a number replaces the reference, nothing (or 0) takes it
 * back. The whole map goes to the server, which keeps it as one setting.
 */
export function withOwnReference(
  refs: Partial<Record<string, number>> | undefined,
  code: string,
  value: number | null
): Partial<Record<string, number>> {
  const next = { ...(refs ?? {}) }
  if (value && value > 0) next[code] = value
  else delete next[code]
  return next
}
