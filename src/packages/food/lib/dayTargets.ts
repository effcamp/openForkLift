// Training days and rest days: more food (mostly carbs) when you train, a little less when you
// rest, and the weekly total stays exactly what your targets say. Protein and fat do not move.
import type { MacroTargets } from '@/db/schema'
import { weekdayOf } from '@forklift/core/time'
import type { TrainingPlan } from '@forklift/core/training-days'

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

/**
 * The day's targets: + extra on training days, and on rest days the same amount spread back out so
 * the week adds up (extra x training days / rest days). Carbs carry the difference (4 kcal per g).
 */
export function adjustForDay(t: MacroTargets | null, conf: DayTargetsConf | undefined, training: boolean | null, perWeek: number, date?: string): { targets: MacroTargets | null; delta: number } {
  if (t && conf?.enabled && conf.source === 'custom' && t.energy !== undefined) {
    // a day never drops below 60 % of the base target, whatever was typed
    const delta = date ? Math.max(Math.round(conf.perDay?.[weekdayOf(date)] || 0), -Math.round(t.energy * 0.4)) : 0
    if (!delta) return { targets: t, delta: 0 }
    const out: MacroTargets = { ...t, energy: t.energy + delta }
    if (t.carbohydrate !== undefined) out.carbohydrate = Math.max(0, Math.round(t.carbohydrate + delta / 4))
    return { targets: out, delta }
  }
  if (!t || !conf?.enabled || training === null || t.energy === undefined || perWeek <= 0 || perWeek >= 7) return { targets: t, delta: 0 }
  // rest days never drop below three quarters of the base target, however many training days there are
  const delta = Math.round(training ? conf.extraKcal : -Math.min((conf.extraKcal * perWeek) / (7 - perWeek), t.energy * 0.25))
  const out: MacroTargets = { ...t, energy: t.energy + delta }
  if (t.carbohydrate !== undefined) out.carbohydrate = Math.max(0, Math.round(t.carbohydrate + delta / 4))
  return { targets: out, delta }
}

/** What the gym says of the days: those with a finished workout, and the coming ones (core/training-days.ts). */
export interface GymDays {
  done: Set<string>
  plan: TrainingPlan | null
}

/**
 * Whether a date is a training day. Weekdays: fixed. The gym: a workout done that day, else the plan
 * for that day; a day it says nothing of counts as rest, an open day of a loop too.
 */
export function isTrainingDay(conf: DayTargetsConf, date: string, og?: GymDays | null, notes: LoopWeeks = []): boolean | null {
  if (!conf.enabled || conf.source === 'custom') return null
  if (conf.source === 'weekdays' || !og) return conf.weekdays.includes(weekdayOf(date))
  if (og.done.has(date)) return true
  if (!og.plan) return false
  const { today, week, loop } = og.plan
  // a day gone by keeps the rule it had, whether a loop runs now or not
  if (date < today) return !loopWeekOn(notes, date)?.loop && (week[date] ?? false)
  return loop ? loop.days.includes(date) : (week[date] ?? false)
}

/** How many training days a week the balancing assumes: by the fixed weekdays, whether a loop runs or not. */
export function trainingPerWeek(conf: DayTargetsConf, og?: Pick<GymDays, 'plan'> | null, fallback = 3): number {
  if (conf.source === 'weekdays' || !og) return new Set(conf.weekdays).size
  const planned = Object.values(og.plan?.week ?? {})
  if (planned.length >= 7) return Math.round((planned.filter(Boolean).length / planned.length) * 7)
  return fallback
}

/**
 * Which rule held from which day: a loop's, or the weekdays'. A loop leaves no trace of when it ran, and without this the
 * days gone by would get other targets each time one starts or stops. `perWeek` balances the rest days; null goes by the
 * weekdays as they are now, until a loop starts and what they said is kept.
 */
export type LoopWeeks = { from: string; loop: boolean; perWeek: number | null }[]

/** The note that holds on a day; none is the weekdays. */
export const loopWeekOn = (notes: LoopWeeks, date: string): LoopWeeks[number] | undefined => notes.filter((n) => n.from <= date).at(-1)

/**
 * The notes with what holds from `today` on: a loop with so many workouts a week, or null for the weekdays. The same list
 * when they say so already. `weekdays` is how many training days the weekdays say now.
 */
export function noteLoopWeek(notes: LoopWeeks, today: string, loop: number | null, weekdays: number): LoopWeeks {
  const last = notes.at(-1)
  if (loop === null ? !last?.loop : last?.loop && last.perWeek === loop) return notes
  const before = notes.filter((n) => n.from < today)
  const held = before.at(-1)
  if (loop === null) {
    // stopped on the day it started: the weekdays go on as if nothing had been
    if (held?.loop) return [...before, { from: today, loop: false, perWeek: null }]
    return before.map((n) => (n === held ? { ...n, perWeek: null } : n))
  }
  if (held?.loop && held.perWeek === loop) return before
  const kept = before.length ? before.map((n) => (n.loop ? n : { ...n, perWeek: n.perWeek ?? weekdays })) : [{ from: '', loop: false, perWeek: weekdays }]
  return [...kept, { from: today, loop: true, perWeek: loop }]
}
