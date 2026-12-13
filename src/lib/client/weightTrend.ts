// The direction of body weight: a straight line through the last six weeks of weigh-ins (day to
// day noise of water and salt averages out), and when a goal is set, roughly when the line
// reaches it. No forecast from too little data, and none when the line points away from the goal.
const DAY = 86_400_000

export interface Trend {
  /** kg per week, negative when losing */
  perWeek: number
  /** the day the line reaches the goal, or null */
  eta: string | null
}

export function weightTrend(weights: { date: string; weightKg: number }[], goalKg: number | null, today: string): Trend | null {
  const end = Date.parse(today + 'T12:00:00Z')
  const pts = weights.map((w) => ({ x: (Date.parse(w.date + 'T12:00:00Z') - end) / DAY, y: w.weightKg })).filter((p) => p.x >= -42 && p.x <= 0)
  if (pts.length < 3 || pts[pts.length - 1].x - pts[0].x < 7) return null
  const n = pts.length
  const mx = pts.reduce((a, p) => a + p.x, 0) / n
  const my = pts.reduce((a, p) => a + p.y, 0) / n
  const sxx = pts.reduce((a, p) => a + (p.x - mx) ** 2, 0)
  const slope = pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / sxx // kg per day
  const perWeek = slope * 7
  let eta: string | null = null
  if (goalKg && Math.abs(perWeek) >= 0.05) {
    const now = my + slope * (0 - mx) // where the line is today
    const days = (goalKg - now) / slope
    if (days > 0 && days < 730) eta = new Date(end + days * DAY).toISOString().slice(0, 10)
  }
  return { perWeek, eta }
}
