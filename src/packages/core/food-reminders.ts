// What the phone reminds you of in food: each scheduled supplement dose at its time, and, when
// switched on, breakfast, lunch and dinner a little after you usually eat them. The app works the
// reminders out here for the next days and hands them to the phone (lib/food-reminders.ts, then
// FoodReminders.java), which fires them with the app closed.
//
// The rules:
// - A dose is due on a food day when its supplement is in the stack, not paused, and its schedule
//   has that weekday (an empty list is every day). One already taken today is not reminded.
// - A meal is reminded on every day, unless something is already logged in it today.
// - Times are wall-clock times ('HH:MM') on the food day. A food day can start after midnight
//   (Settings, Food, Day starts at): a dose at 00:30 with a day start of 4 belongs to the food day
//   before, and rings on the calendar day after it.
// - Nothing in the past is handed over: the phone never rings late for a time that has gone.
// - A supplement's reminder can be snoozed for the lengths the supplement offers. Which dose is
//   snoozed until when is the phone's own business (FoodReminderPlan.java); it stays the dose of its
//   food day, also when the snooze runs past midnight.
import { addDays, instantAt, isClock, isDay, weekdayOf, zoneHere, type ClockTime } from './time.ts'
import type { ISODate, Millis } from './model.ts'

/** The meals that can have a reminder: the built-in ones every diary starts with. */
export const REMINDER_MEALS = ['breakfast', 'lunch', 'dinner'] as const
export type ReminderMeal = (typeof REMINDER_MEALS)[number]

/** When each meal is usually eaten. */
export const USUAL_MEAL_TIME: Record<ReminderMeal, ClockTime> = { breakfast: '08:00', lunch: '12:30', dinner: '19:00' }
/** How long after the usual time a meal's reminder comes by default: time to have eaten and log it. */
export const MEAL_REMINDER_DELAY_MIN = 30
/** How many days ahead the reminders are worked out. Opening the app works them out again. */
export const FOOD_REMINDER_DAYS = 14

/** The settings of the reminders, as the profile keeps them once cleaned (S.foodReminders: lib/food-reminder-settings.ts). */
export interface FoodReminderSettings {
  /** a reminder at each scheduled supplement dose */
  supplements: boolean
  /** each meal's reminder: on or off, and its time */
  meals: Record<ReminderMeal, { on: boolean; time: ClockTime }>
}

/** How long a supplement's reminder can be snoozed for, in minutes: each supplement offers any of these, or none. */
export const SNOOZE_CHOICES = [15, 30, 60] as const
export type SnoozeMinutes = (typeof SNOOZE_CHOICES)[number]

/** The snooze lengths a supplement offers, shortest first. All of them until it says otherwise; empty when snooze is off. */
export function snoozeLengths(kept: readonly number[] | null | undefined): SnoozeMinutes[] {
  return SNOOZE_CHOICES.filter(m => !kept || kept.includes(m))
}

/** A wall-clock time `minutes` later, within the day (23:50 + 30 is 00:20). */
export function addMinutes(clock: ClockTime, minutes: number): ClockTime {
  const [h = 0, m = 0] = clock.split(':').map(Number)
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

/** Supplement reminders on (a dose has a time because you gave it one), meal reminders off. */
export const DEFAULT_FOOD_REMINDERS: FoodReminderSettings = {
  supplements: true,
  meals: {
    breakfast: { on: false, time: addMinutes(USUAL_MEAL_TIME.breakfast, MEAL_REMINDER_DELAY_MIN) },
    lunch: { on: false, time: addMinutes(USUAL_MEAL_TIME.lunch, MEAL_REMINDER_DELAY_MIN) },
    dinner: { on: false, time: addMinutes(USUAL_MEAL_TIME.dinner, MEAL_REMINDER_DELAY_MIN) }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Settings as kept, cleaned: anything missing or not readable is the default. */
export function cleanFoodReminders(v: unknown): FoodReminderSettings {
  const src = isRecord(v) ? v : {}
  const meals = isRecord(src.meals) ? src.meals : {}
  const out: FoodReminderSettings = {
    supplements: typeof src.supplements === 'boolean' ? src.supplements : DEFAULT_FOOD_REMINDERS.supplements,
    meals: { ...DEFAULT_FOOD_REMINDERS.meals }
  }
  for (const id of REMINDER_MEALS) {
    const m = meals[id]
    const def = DEFAULT_FOOD_REMINDERS.meals[id]
    out.meals[id] = isRecord(m)
      ? { on: m.on === true, time: isClock(m.time) ? (m.time as ClockTime) : def.time }
      : { ...def }
  }
  return out
}

/** A supplement of the stack, as the reminders read it. */
export interface ReminderStackItem {
  supplementId: string
  /** false while it is paused */
  active: boolean
  /** null when it has no schedule; `days` 0 = Sunday, empty for every day */
  schedule: { times: string[]; days: number[]; servings: number } | null
  /** today's doses, as the server answered them for the food day */
  today: { doses: { time: string; taken: boolean }[] }
}

/** A reminder worked out: what, which food day it counts on, and when it rings. */
interface Due {
  /** the food day: what the dose or the meal is logged on */
  foodDate: ISODate
  /** the calendar day and wall-clock time it rings at */
  date: ISODate
  time: ClockTime
  /** when that is, in the zone it was worked out in */
  at: Millis
}
export interface DueDose extends Due {
  kind: 'dose'
  supplementId: string
  servings: number
}
export interface DueMeal extends Due {
  kind: 'meal'
  slot: ReminderMeal
  /** the saved meals the meal plan puts in it that day (lib/food-plan.ts plannedOn), in plan order */
  planned: string[]
}

/** Where a time of a food day falls: before the day start it is on the calendar day after. */
export function ringsOn(foodDate: ISODate, time: ClockTime, dayStartHour: number): ISODate {
  const h = Number(time.slice(0, 2))
  return h < dayStartHour ? addDays(foodDate, 1) : foodDate
}

interface Window {
  /** today's food day (core/food-prefs.ts foodDay) */
  today: ISODate
  dayStartHour: number
  now: Millis
  tz?: string
  days?: number
}

function* foodDays({ today, days = FOOD_REMINDER_DAYS }: Window): Generator<ISODate> {
  for (let i = 0; i < days; i++) yield addDays(today, i)
}

function when(foodDate: ISODate, time: ClockTime, w: Window): Due | null {
  if (!isClock(time)) return null
  const date = ringsOn(foodDate, time, w.dayStartHour)
  const at = instantAt(date, time, w.tz ?? zoneHere())
  return at > w.now ? { foodDate, date, time, at } : null
}

/** Every scheduled dose still to come in the window, soonest first. */
export function dueDoses(items: readonly ReminderStackItem[], w: Window): DueDose[] {
  if (!isDay(w.today)) return []
  const out: DueDose[] = []
  for (const day of foodDays(w)) {
    const weekday = weekdayOf(day)
    for (const item of items) {
      const s = item.schedule
      if (!item.active || !s || !(s.days.length === 0 || s.days.includes(weekday))) continue
      for (const time of new Set(s.times)) {
        if (day === w.today && item.today.doses.some(d => d.time === time && d.taken)) continue
        const due = when(day, time, w)
        if (due) out.push({ ...due, kind: 'dose', supplementId: item.supplementId, servings: s.servings })
      }
    }
  }
  return out.sort((a, b) => a.at - b.at)
}

/**
 * Every meal reminder still to come in the window, soonest first. `meals` are the diary's meals (a
 * meal taken out of the diary is not reminded), `loggedToday` the meals with something in them
 * today, `planned` what the meal plan puts in a meal on a day.
 */
export function dueMeals(
  settings: FoodReminderSettings,
  {
    meals,
    loggedToday,
    planned,
    ...w
  }: Window & {
    meals: readonly string[]
    loggedToday: readonly string[]
    planned: (date: ISODate, slot: ReminderMeal) => string[]
  }
): DueMeal[] {
  if (!isDay(w.today)) return []
  const out: DueMeal[] = []
  for (const day of foodDays(w)) {
    for (const slot of REMINDER_MEALS) {
      const m = settings.meals[slot]
      if (!m.on || !meals.includes(slot)) continue
      if (day === w.today && loggedToday.includes(slot)) continue
      const due = when(day, m.time, w)
      if (due) out.push({ ...due, kind: 'meal', slot, planned: planned(day, slot) })
    }
  }
  return out.sort((a, b) => a.at - b.at)
}
