// Which days of the diary count as fully logged. The estimate of what someone burns lives on them: a
// forgotten dinner that passes as a light day makes the burn look lower than it is.
import { mealsToLog } from '@forklift/core/food-prefs'

export interface DiaryDayFacts {
  kcal: number
  /** entries whose kcal nobody knows */
  unknown: number
  /** the meals with something in them */
  meals: ReadonlySet<string>
}
type Answer = 'skipped' | 'unknown'
export interface DayGaps {
  /** main meals with nothing in them and nothing said about it */
  open: string[]
  /** nothing missing, or only meals that were skipped */
  full: boolean
}

const LOOK_BACK = 28
/** With fewer logged days than this behind it, a day is expected to have every main meal. */
const ENOUGH_DAYS = 7

const DAY = 86_400_000
const shift = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10)

/**
 * The meals a day should have: the main ones, less those the person seldom logs (someone who never
 * eats breakfast is not asked about it every day). Told from the four weeks before the day, by a
 * share of at least half their logged days.
 */
export function expectedMeals(date: string, days: ReadonlyMap<string, DiaryDayFacts>, slots: readonly { id: string; name: string }[]): string[] {
  const main = mealsToLog(slots).map((m) => m.id)
  const before: DiaryDayFacts[] = []
  for (let n = 1; n <= LOOK_BACK; n++) {
    const d = days.get(shift(date, -n))
    if (d) before.push(d)
  }
  if (before.length < ENOUGH_DAYS) return main
  return main.filter((id) => before.filter((d) => d.meals.has(id)).length * 2 >= before.length)
}

/**
 * A day counts when every meal expected of it has something in it or was skipped, all its kcal are
 * known, and it does not look half logged (under 800 kcal, or 40 % of the target). A day the person
 * explained, by saying which meals they skipped, may be lighter than that.
 */
export function dayGaps(date: string, day: DiaryDayFacts, expected: readonly string[], answers: ReadonlyMap<string, Answer> | undefined, target: number | undefined): DayGaps {
  const empty = expected.filter((id) => !day.meals.has(id))
  const open = empty.filter((id) => !answers?.has(id))
  const explained = empty.length > 0 && empty.every((id) => answers?.get(id) === 'skipped')
  const enough = explained ? day.kcal > 0 : day.kcal >= Math.max(800, target ? 0.4 * target : 0)
  return { open, full: day.unknown === 0 && enough && (explained || empty.length === 0) }
}
