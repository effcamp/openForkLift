// The week so far against the target, Monday to yesterday: "640 kcal under" means room for a bigger
// Saturday without losing the week. Only fully logged days count, and at least two of them.
export interface BalanceDay {
  date: string
  logged: boolean
  incomplete: boolean
  energy?: number
  target?: number | null
}

/** Monday of the week `iso` is in (ISO weeks start on Monday). */
export function mondayOf(iso: string): string {
  const d = new Date(iso + 'T12:00:00Z')
  const back = (d.getUTCDay() + 6) % 7
  return new Date(d.getTime() - back * 86_400_000).toISOString().slice(0, 10)
}

export function weekBalance(days: BalanceDay[], today: string): { kcal: number; days: number } | null {
  const from = mondayOf(today)
  const done = days.filter((d) => d.date >= from && d.date < today && d.logged && !d.incomplete && d.target && d.energy !== undefined && d.energy >= 800)
  if (done.length < 2) return null
  return { kcal: Math.round(done.reduce((a, d) => a + (d.energy! - d.target!), 0)), days: done.length }
}
