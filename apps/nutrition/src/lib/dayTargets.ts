// Training days and rest days: more food (mostly carbs) when you train, a little less when you
// rest, and the weekly total stays exactly what your targets say. Protein and fat do not move.
import type { MacroTargets } from '@/db/schema'

export interface DayTargetsConf {
  enabled: boolean
  /** which days count as training: fixed weekdays, or what the gym says (done or planned; 'opengym'
   *  is the same, from the days of the link between the two apps) */
  source: 'weekdays' | 'gym' | 'opengym' | 'custom'
  /** 0 = Sunday .. 6 = Saturday */
  weekdays: number[]
  /** kcal more on a training day */
  extraKcal: number
  /** source 'custom': kcal more or less than the base target per weekday, index 0 = Sunday */
  perDay?: number[]
}

/** What a custom week adds up to against seven base days (0 = the week total is kept). */
export const weekBalance = (perDay: number[] | undefined) => (perDay ?? []).reduce((a, v) => a + (v || 0), 0)

/**
 * Bring a custom week back to its total: the difference is taken from (or given to) the days that
 * are not above the base, in steps of 10 kcal; the high days stay as the person set them.
 */
export function balanceWeek(perDay: number[]): number[] {
  const out = Array.from({ length: 7 }, (_, i) => Math.round(perDay[i] || 0))
  const off = weekBalance(out)
  if (off === 0) return out
  let idx = out.map((v, i) => ((off > 0 ? v <= 0 : v >= 0) ? i : -1)).filter(i => i >= 0)
  if (!idx.length) idx = [0, 1, 2, 3, 4, 5, 6]
  const each = Math.trunc(off / idx.length / 10) * 10
  for (const i of idx) out[i] -= each
  out[idx[idx.length - 1]] -= off - each * idx.length
  return out
}

export const DEFAULT_DAY_TARGETS: DayTargetsConf = {
  enabled: false,
  source: 'weekdays',
  weekdays: [1, 3, 5],
  extraKcal: 200
}

/**
 * The day's targets: + extra on training days, and on rest days the same amount spread back out so
 * the week adds up (extra x training days / rest days). Carbs carry the difference (4 kcal per g).
 */
export function adjustForDay(
  t: MacroTargets | null,
  conf: DayTargetsConf | undefined,
  training: boolean | null,
  perWeek: number,
  date?: string
): { targets: MacroTargets | null; delta: number } {
  if (t && conf?.enabled && conf.source === 'custom' && t.energy !== undefined) {
    // a day never drops below 60 % of the base target, whatever was typed
    const delta = date ? Math.max(Math.round(conf.perDay?.[weekday(date)] || 0), -Math.round(t.energy * 0.4)) : 0
    if (!delta) return { targets: t, delta: 0 }
    const out: MacroTargets = { ...t, energy: t.energy + delta }
    if (t.carbohydrate !== undefined) out.carbohydrate = Math.max(0, Math.round(t.carbohydrate + delta / 4))
    return { targets: out, delta }
  }
  if (!t || !conf?.enabled || training === null || t.energy === undefined || perWeek <= 0 || perWeek >= 7)
    return { targets: t, delta: 0 }
  // rest days never drop below three quarters of the base target, however many training days there are
  const delta = Math.round(
    training ? conf.extraKcal : -Math.min((conf.extraKcal * perWeek) / (7 - perWeek), t.energy * 0.25)
  )
  const out: MacroTargets = { ...t, energy: t.energy + delta }
  if (t.carbohydrate !== undefined) out.carbohydrate = Math.max(0, Math.round(t.carbohydrate + delta / 4))
  return { targets: out, delta }
}

const weekday = (iso: string) => new Date(iso + 'T12:00:00Z').getUTCDay()

/**
 * Whether a date is a training day. Weekdays: fixed. openGym: a workout done that day, else the plan
 * for that day (routine = training, 'rest' = rest); unknown days count as rest.
 */
export function isTrainingDay(
  conf: DayTargetsConf,
  date: string,
  og?: { done: Set<string>; plan: Record<string, string> } | null
): boolean | null {
  if (!conf.enabled || conf.source === 'custom') return null
  if (conf.source === 'weekdays' || !og) return conf.weekdays.includes(weekday(date))
  if (og.done.has(date)) return true
  const p = og.plan[date]
  return p !== undefined ? p !== 'rest' : false
}

/** How many training days a week the balancing assumes. */
export function trainingPerWeek(
  conf: DayTargetsConf,
  og?: { plan: Record<string, string> } | null,
  fallback = 3
): number {
  if (conf.source === 'weekdays' || !og) return new Set(conf.weekdays).size
  const planned = Object.values(og.plan)
  if (planned.length >= 7) return Math.round((planned.filter(p => p !== 'rest').length / planned.length) * 7)
  return fallback
}
