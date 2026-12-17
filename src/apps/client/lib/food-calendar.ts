// The diary's calendar: which meals of a day were logged, so that a missed one stands out (issue
// #324). Snacks and drinks do not count, as a day without them is not a day forgotten.
export interface CalendarMeal {
  id: string
  name: string
}

export interface LoggedDay {
  /** one per meal, in their order */
  meals: { name: string; logged: boolean }[]
  full: boolean
}

/**
 * What the calendar shows for a day, or null for nothing: a day before the diary began, and one
 * ahead with nothing planned, were not missed.
 */
export function loggedDay(
  date: string,
  today: string,
  meals: readonly CalendarMeal[],
  diary: { first: string | null; days: Record<string, string[]> } | undefined
): LoggedDay | null {
  if (!diary?.first || date < diary.first || !meals.length) return null
  const had = diary.days[date] ?? []
  if (date > today && !had.length) return null
  const list = meals.map(m => ({ name: m.name, logged: had.includes(m.id) }))
  return { meals: list, full: list.every(m => m.logged) }
}
