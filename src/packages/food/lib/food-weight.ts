// Food next to weight, week by week (docs/design/FOOD_AND_WEIGHT.md): what the food should have done
// to the weight, and what it did. It builds on the check-in's estimate and trend and has none of its
// own, so every screen shows the same burn and the same trend weight.
//
// The burn is worked out from food and weight, so a week held against a burn that already includes
// that week always seems to agree. Each comparison therefore uses the burn as it stood before.
import { FAT_CLAMP, trendOf } from '@forklift/core/weight-trend'
import type { FatTrend, FoodWeightWait, PairWeek, Verdict } from '@forklift/contract/food/types'
import { estimateExpenditure, KCAL_PER_KG, typicalDay, type ExpDay, type ExpPoint } from './expenditure'

/** A day as the comparison reads it. */
export interface PairDay extends ExpDay {
  /** the scale's body fat that day, % */
  fatPct?: number
  /** share of the day's kcal that was guessed rather than weighed or looked up, 0..1 */
  estimated?: number
}

/** A week counts with this many fully logged days and weigh-ins. */
const MIN_FULL_DAYS = 4
const MIN_WEIGH_INS = 2
/** The verdict looks at this many finished weeks and needs this many of them to count. */
const VERDICT_WEEKS = 4
const MIN_WEEKS = 3
/** How sure the burn must have been before those weeks, or the first guess would be on trial. */
const MIN_CONFIDENCE = 0.5
/** kg a week between what the food says and what the scale says. */
const AGREE_KG = 0.15
const APART_KG = 0.3
/** Eating this much more or less than the week before moves water first: that week and the next say little. */
const STEP_SHARE = 0.15
const FAT_DAYS = 28
const FAT_READINGS = 8
/** A change of body fat smaller than this (in points) is called steady. */
const FAT_STEADY = 0.5

const DAY = 86_400_000
const shift = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10)
/** The Monday of the week a day is in. */
const mondayOf = (iso: string) => shift(iso, -((new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7))
const sum = (v: number[]) => v.reduce((a, x) => a + x, 0)
const mean = (v: number[]) => sum(v) / v.length
const round2 = (v: number) => Math.round(v * 100) / 100
const round1 = (v: number) => Math.round(v * 10) / 10

/** The body fat trend per day, null before the first reading. */
export const fatTrend = (days: PairDay[]) => trendOf(days.map((d) => d.fatPct), FAT_CLAMP)

/** The days cut into weeks from Monday, as index ranges. */
function weeksOf(days: PairDay[]): { from: string; start: number; end: number }[] {
  const out: { from: string; start: number; end: number }[] = []
  days.forEach((d, i) => {
    const from = mondayOf(d.date)
    const last = out.at(-1)
    if (last?.from === from) last.end = i
    else out.push({ from, start: i, end: i })
  })
  return out
}

// A week's logged days, weigh-ins, energy and mean energy a day.
function weekIntake(list: PairDay[]) {
  const full = list.flatMap((d) => (d.intake === undefined ? [] : [{ kcal: d.intake, guessed: d.intake * (d.estimated ?? 0) }]))
  const weighIns = list.filter((d) => d.weightKg !== undefined).length
  const kcal = sum(full.map((d) => d.kcal))
  const eaten = full.length ? kcal / full.length : null
  return { full, weighIns, kcal, eaten }
}

// Whether eating changed by a step from the week before, both weeks logged well enough to say.
function steppedFrom(prev: PairWeek | undefined, eaten: number | null, fullDays: number): boolean {
  return !!prev?.eaten && eaten !== null && prev.fullDays >= MIN_FULL_DAYS && fullDays >= MIN_FULL_DAYS && Math.abs(eaten - prev.eaten) > STEP_SHARE * prev.eaten
}

/**
 * The weeks of `days` (consecutive, oldest first, up to yesterday), oldest first. `points` is the
 * check-in's estimate over the same days.
 */
export function pairWeeks(days: PairDay[], points: ExpPoint[]): PairWeek[] {
  const fat = fatTrend(days)
  const out: PairWeek[] = []
  let stepBefore = false
  for (const { from, start, end } of weeksOf(days)) {
    const list = days.slice(start, end + 1)
    const { full, weighIns, kcal, eaten } = weekIntake(list)
    const before = points[start - 1]
    const startKg = before?.trendKg ?? null
    const endKg = points[end].trendKg
    const endFat = fat[end]
    const burn = before && before.confidence >= MIN_CONFIDENCE ? before.tdee : null
    const counts = list.length === 7 && full.length >= MIN_FULL_DAYS && weighIns >= MIN_WEIGH_INS && startKg !== null && endKg !== null
    const step = steppedFrom(out.at(-1), eaten, full.length)
    out.push({
      from,
      to: days[end].date,
      done: shift(from, 6) === days[end].date,
      fullDays: full.length,
      weighIns,
      eaten: eaten === null ? null : Math.round(eaten),
      estimated: kcal ? round2(sum(full.map((d) => d.guessed)) / kcal) : 0,
      burn,
      expectedKg: burn !== null && eaten !== null && counts ? round2(((eaten - burn) * 7) / KCAL_PER_KG) : null,
      changeKg: counts ? round2(endKg - startKg) : null,
      trendKg: endKg,
      fatPct: endFat === null ? null : round1(endFat),
      counts,
      settling: step || stepBefore,
    })
    stepBefore = step
  }
  return out
}

/**
 * Whether food and scale agree over the last four finished weeks, or null while that can't be said:
 * the burn was not known well enough before them, or fewer than three of them count.
 */
export function verdictOf(weeks: PairWeek[]): Verdict | null {
  const last = weeks.filter((w) => w.done).slice(-VERDICT_WEEKS)
  const burn = last[0]?.burn
  const used = last.flatMap((w) => (w.settling || w.eaten === null || w.changeKg === null ? [] : [{ eaten: w.eaten, changeKg: w.changeKg }]))
  if (last.length < VERDICT_WEEKS || !burn || used.length < MIN_WEEKS) return null
  const eaten = mean(used.map((w) => w.eaten))
  const expectedKg = ((eaten - burn) * 7) / KCAL_PER_KG
  const changeKg = mean(used.map((w) => w.changeKg))
  const off = Math.abs(changeKg - expectedKg)
  return {
    kind: off < AGREE_KG ? 'agree' : off < APART_KG ? 'roughly' : 'apart',
    from: last[0].from,
    to: last[last.length - 1].to,
    weeks: used.length,
    eaten: Math.round(eaten),
    burn,
    expectedKg: round2(expectedKg),
    changeKg: round2(changeKg),
    gapKcal: Math.round(((changeKg - expectedKg) * KCAL_PER_KG) / 7 / 10) * 10,
  }
}

/** Where body fat is going, from the scale: only its direction is worth much, so it waits for four weeks and eight readings. */
export function fatDirection(days: PairDay[], points: ExpPoint[]): FatTrend | null {
  const fat = fatTrend(days)
  const end = days.length - 1
  const start = end - FAT_DAYS
  const now = fat[end]
  const then = fat[start]
  if (now == null || then == null || days.slice(start).filter((d) => d.fatPct !== undefined).length < FAT_READINGS) return null
  const changePct = now - then
  // the fat and the lean mass behind a trend weight, kg
  const split = (kg: number | null, pct: number) => (kg === null ? null : { fat: (kg * pct) / 100, lean: kg * (1 - pct / 100) })
  const masses = split(points[end].trendKg, now)
  const before = split(points[start].trendKg, then)
  return {
    direction: changePct <= -FAT_STEADY ? 'down' : changePct >= FAT_STEADY ? 'up' : 'steady',
    nowPct: round1(now),
    changePct: round1(changePct),
    fatKg: masses && round1(masses.fat),
    leanKg: masses && round1(masses.lean),
    fatChangeKg: masses && before && round1(masses.fat - before.fat),
    leanChangeKg: masses && before && round1(masses.lean - before.lean),
  }
}

const MAX_WAIT_WEEKS = 20

/**
 * Why there is no verdict yet, and in about how many weeks there is one if every day from here on is
 * logged in full and weighed in, by playing those weeks through (null when that is not in sight).
 */
export function waitFor(days: PairDay[], prior: number, weeks: PairWeek[]): FoodWeightWait {
  const last = weeks.filter((w) => w.done).slice(-VERDICT_WEEKS)
  const reason = last.length < VERDICT_WEEKS || !last[0].burn ? 'early' : last.filter((w) => w.counts).length >= MIN_WEEKS ? 'settling' : 'gaps'
  const typical = typicalDay(days, prior)
  const ahead = [...days]
  for (let n = 1; n <= MAX_WAIT_WEEKS; n++) {
    // up to the next Sunday, then a week at a time
    let day = days.length ? ahead[ahead.length - 1].date : null
    if (!day) break
    do {
      day = shift(day, 1)
      ahead.push({ date: day, ...typical })
    } while (shift(mondayOf(day), 6) !== day)
    if (verdictOf(pairWeeks(ahead, estimateExpenditure(ahead, prior).points))) return { reason, weeks: n }
  }
  return { reason, weeks: null }
}
