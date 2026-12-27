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
export function isTrainingDay(conf: DayTargetsConf, date: string, og?: GymDays | null): boolean | null {
  if (!conf.enabled || conf.source === 'custom') return null
  if (conf.source === 'weekdays' || !og) return conf.weekdays.includes(weekdayOf(date))
  if (og.done.has(date)) return true
  return og.plan?.loop ? og.plan.loop.days.includes(date) : (og.plan?.week[date] ?? false)
}

/** How many training days a week the balancing assumes: by the fixed weekdays, whether a loop runs or not. */
export function trainingPerWeek(conf: DayTargetsConf, og?: Pick<GymDays, 'plan'> | null, fallback = 3): number {
  if (conf.source === 'weekdays' || !og) return new Set(conf.weekdays).size
  const planned = Object.values(og.plan?.week ?? {})
  if (planned.length >= 7) return Math.round((planned.filter(Boolean).length / planned.length) * 7)
  return fallback
}

/**
 * From which day the balancing went by a loop's workouts a week, and by the weekdays again (null). A loop leaves no
 * trace of when it ran, and without this the rest days gone by would get other targets each time one starts or stops.
 */
export type LoopWeeks = { from: string; perWeek: number | null }[]

const lastOf = (notes: LoopWeeks): number | null => notes.at(-1)?.perWeek ?? null

/** The notes with what holds from `today` on; the same list when they say so already. */
export function noteLoopWeek(notes: LoopWeeks, today: string, perWeek: number | null): LoopWeeks {
  if (lastOf(notes) === perWeek) return notes
  const before = notes.filter((n) => n.from < today)
  return lastOf(before) === perWeek ? before : [...before, { from: today, perWeek }]
}

/** What held on a day: a loop's workouts a week, or null for the weekdays. */
export const loopWeekOn = (notes: LoopWeeks, date: string): number | null => lastOf(notes.filter((n) => n.from <= date))
