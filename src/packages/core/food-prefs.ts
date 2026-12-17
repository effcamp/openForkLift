// The food settings the screens follow: kcal or kJ, metric or imperial amounts, and the hour a
// food day starts. Nutrition keeps them on its user (`energyUnit`, `unitSystem`,
// `settings.dayStartHour`, PATCH /me); values stay stored in kcal, grams and millilitres, and only
// what is shown and typed changes. Ported from nutrition's lib/client/format.ts.
//
// The rules are pure and take the setting. The screens read the person's settings through
// `foodPrefs()`, which store/useFood.ts keeps current (and remembers on this device, so the first
// screen after a restart is already right).

export type EnergyUnit = 'kcal' | 'kj'
export type UnitSystem = 'metric' | 'imperial'

export interface FoodPrefs {
  energyUnit: EnergyUnit
  unitSystem: UnitSystem
  /** 0 (midnight) to 6: a snack at 01:30 with a day start of 4 still belongs to the evening before */
  dayStartHour: number
}

export const DEFAULT_PREFS: FoodPrefs = { energyUnit: 'kcal', unitSystem: 'metric', dayStartHour: 0 }

/** The hours a day can start at, as nutrition allows them. */
export const DAY_START_HOURS = [0, 1, 2, 3, 4, 5, 6] as const

export const KJ_PER_KCAL = 4.184
/** a US fluid ounce in ml, and an ounce in grams */
export const FL_OZ_ML = 29.5735295625
export const OZ_G = 28.349523125
export const CM_PER_IN = 2.54

/** A day start nutrition accepts: a whole hour from 0 to 6, anything else is midnight. */
export const cleanDayStart = (h: unknown): number => (typeof h === 'number' && h > 0 && h <= 6 ? Math.floor(h) : 0)

/** The settings out of nutrition's user, with the defaults where it says nothing. */
export function prefsOf(
  user: { energyUnit?: unknown; unitSystem?: unknown; settings?: { dayStartHour?: unknown } } | null | undefined
): FoodPrefs {
  return {
    energyUnit: user?.energyUnit === 'kj' ? 'kj' : 'kcal',
    unitSystem: user?.unitSystem === 'imperial' ? 'imperial' : 'metric',
    dayStartHour: cleanDayStart(user?.settings?.dayStartHour)
  }
}

/** The food day `now` belongs to: the wall-clock date `dayStartHour` hours earlier. */
export function foodDay(now: Date, dayStartHour: number): string {
  const d = new Date(now.getTime() - cleanDayStart(dayStartHour) * 3_600_000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** kcal in the unit shown, not rounded. */
export const energyIn = (kcal: number, unit: EnergyUnit): number => (unit === 'kj' ? kcal * KJ_PER_KCAL : kcal)

/** A number typed in the unit shown, back in kcal (what the server keeps), whole. */
export const kcalFrom = (v: number, unit: EnergyUnit): number => Math.round(unit === 'kj' ? v / KJ_PER_KCAL : v)

/** The step of an energy stepper (50 kcal), in the unit shown: 200 kJ is about 50 kcal. */
export const energyStep = (unit: EnergyUnit): number => (unit === 'kj' ? 200 : 50)

/** ml as typed with the setting: fl oz with imperial, whole. */
export const volumeIn = (ml: number, system: UnitSystem): number =>
  system === 'imperial' ? Math.round(ml / FL_OZ_ML) : Math.round(ml)

/** A volume typed with the setting, back in ml. */
export const mlFrom = (v: number, system: UnitSystem): number =>
  system === 'imperial' ? Math.round(v * FL_OZ_ML) : Math.round(v)

/** The two one-tap glasses in ml: 250 and 500 ml, or 8 and 16 fl oz. */
export const glassesMl = (system: UnitSystem): [number, number] =>
  system === 'imperial' ? [Math.round(8 * FL_OZ_ML), Math.round(16 * FL_OZ_ML)] : [250, 500]

/**
 * A weight or volume as it reads: `{ value, unit }`, so the caller formats the number. Metric stays
 * as given (one decimal under 10); imperial is oz or fl oz with one decimal.
 */
export function amountIn(q: number, unit: 'g' | 'ml', system: UnitSystem): { value: number; unit: string } {
  if (system === 'imperial')
    return { value: Math.round((q / (unit === 'g' ? OZ_G : FL_OZ_ML)) * 10) / 10, unit: unit === 'g' ? 'oz' : 'fl oz' }
  return { value: q < 10 ? Math.round(q * 10) / 10 : Math.round(q), unit }
}

/**
 * A day's drinks or the water goal: litres (one decimal), or whole fl oz with imperial. ml under a
 * litre reads as ml.
 */
export function drinkIn(ml: number, system: UnitSystem): { value: number; unit: string } {
  if (system === 'imperial') return { value: Math.round(ml / FL_OZ_ML), unit: 'fl oz' }
  return ml >= 1000 ? { value: Math.round(ml / 100) / 10, unit: 'l' } : { value: Math.round(ml), unit: 'ml' }
}

/** Height in feet and whole inches (5 ft 11 in), from cm. */
export function feetInches(cm: number): { ft: number; inch: number } {
  let ft = Math.floor(cm / CM_PER_IN / 12)
  let inch = Math.round(cm / CM_PER_IN - ft * 12)
  if (inch === 12) {
    ft += 1
    inch = 0
  }
  return { ft, inch }
}

/** Feet and inches back in cm, to a tenth. */
export const cmFrom = (ft: number, inch: number): number => Math.round((ft * 12 + inch) * CM_PER_IN * 10) / 10

// ---------------------------------------------------------------------------------------- meals --

export interface MealSlot {
  id: string
  name: string
  /** the person's choice whether it counts as a protein meal; absent = not chosen (isProteinMeal) */
  proteinMeal?: boolean
}

/** Whether a meal is for snacks, told by its name: eaten through the day, not at one point in it. */
export const isSnack = (m: { name: string }): boolean => /\bsnacks?\b/i.test(m.name)

/**
 * Whether a meal belongs to the day's protein meals goal: as chosen in Settings, Food, else every
 * meal but a snack. Only a choice is ever stored, so this default can never overwrite one.
 */
export const isProteinMeal = (m: { name: string; proteinMeal?: boolean }): boolean => m.proteinMeal ?? !isSnack(m)

/**
 * The meals a day is complete with: all but the snacks, or every one when there is nothing else. By
 * the name alone: whether a meal counts for protein says nothing about logging it.
 */
export function mealsToLog<M extends { id: string; name: string }>(slots: readonly M[]): M[] {
  const main = slots.filter(m => !isSnack(m))
  return main.length ? main : [...slots]
}

/** Nutrition keeps from one to ten meals, each named in up to 40 characters. */
export const MAX_MEALS = 10
export const MEAL_NAME_MAX = 40

/** A new meal's id: lower case, digits and _ only (nutrition's rule), not taken yet. */
export function newMealId(taken: readonly MealSlot[], now: number = Date.now()): string {
  let n = now
  let id = `meal_${n.toString(36)}`
  while (taken.some(s => s.id === id)) id = `meal_${(++n).toString(36)}`
  return id
}

/**
 * The meals to save from the ones edited on screen. A built-in meal whose name was left as the app
 * shows it (`label`) keeps the name it had. Names are trimmed; null when something cannot be saved (no meal, too many, an empty
 * or too long name). The protein meal choice is left out: the server keeps the one it has.
 */
export function mealsToSave(
  edited: readonly MealSlot[],
  before: readonly MealSlot[],
  label: (m: MealSlot) => string
): MealSlot[] | null {
  if (edited.length < 1 || edited.length > MAX_MEALS) return null
  const out: MealSlot[] = []
  for (const s of edited) {
    const name = s.name.trim()
    if (!name || name.length > MEAL_NAME_MAX) return null
    const was = before.find(b => b.id === s.id)
    out.push({ id: s.id, name: was && name === label(was) ? was.name : name })
  }
  return out
}

/** Whether the meals on screen differ from the saved ones (order, names, added or removed). */
export function mealsChanged(
  edited: readonly MealSlot[],
  before: readonly MealSlot[],
  label: (m: MealSlot) => string
): boolean {
  const next = mealsToSave(edited, before, label)
  if (!next)
    return (
      edited.length !== before.length ||
      edited.some((s, i) => s.id !== before[i]?.id || s.name.trim() !== label(before[i]!))
    )
  return JSON.stringify(next) !== JSON.stringify(before.map(({ id, name }) => ({ id, name })))
}

// ------------------------------------------------------------------- the settings in use here --

let current: FoodPrefs = DEFAULT_PREFS

/** The person's settings as last read from the server (or remembered on this device). */
export const foodPrefs = (): FoodPrefs => current

/** store/useFood.ts sets them when nutrition's user is read or changed. */
export function setFoodPrefs(p: FoodPrefs): void {
  current = p
}

/** Today, for the food screens: the person's day start applied. */
export const foodToday = (now: Date = new Date()): string => foodDay(now, current.dayStartHour)
