// Apple Health in the iPhone app and Health Connect in the Android app (the same plugin, OnHealth,
// with the same methods on both phones), write only, behind a switch on this phone (Settings → App).
// What a diary day adds up to goes to Apple Health as one sample per value for that day
// (OnHealthPlugin.swift); writing a day again replaces it, so an edited or emptied day stays right.
// Only days up to today: a planned day is not eaten yet.
import { callNative, hasPlugin } from './native'
import { localISO } from './format'
import type { Day } from './types'
import type { NutrientCode } from '@/lib/nutrients/registry'

/** Payload key (OnHealthPlugin.fields) ← nutrient code, in the unit the registry keeps it in. */
export const HEALTH_FIELDS: Record<string, NutrientCode> = {
  energy: 'energy',
  protein: 'protein',
  carbohydrate: 'carbohydrate',
  fat: 'fat',
  saturatedFat: 'saturated_fat',
  sugars: 'sugars',
  fibre: 'fibre',
  sodium: 'sodium',
  caffeine: 'caffeine',
}

export type HealthValues = Record<string, number>

const ENABLED_KEY = 'on.appleHealth'
const WRITTEN_KEY = 'on.appleHealth.day.'

/**
 * The values of a day for Apple Health: food and the supplements that count toward the totals
 * (the same "combined" totals Today shows), plus the water drunk in ml. Unknown stays out rather
 * than becoming a zero; amounts are rounded to what Apple Health shows anyway.
 */
export function dayHealthValues(day: Pick<Day, 'totals' | 'drinks'>): HealthValues {
  const totals = day.totals.combined.totals
  const out: HealthValues = {}
  for (const [key, code] of Object.entries(HEALTH_FIELDS)) {
    const v = totals[code]
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[key] = Math.round(v * 10) / 10
  }
  if (day.drinks?.ml > 0) out.water = Math.round(day.drinks.ml)
  return out
}

/** The same values always give the same string, so an unchanged day is not written twice. */
export function fingerprint(values: HealthValues): string {
  return JSON.stringify(Object.keys(values).sort().map((k) => [k, values[k]]))
}

/** Whether a day should go to Apple Health at all: not a day ahead (planned), not an invalid date. */
export function shouldWriteDay(date: string, today = localISO()): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today
}

function store(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export const appleHealthAvailable = () => hasPlugin('OnHealth')
export const appleHealthEnabled = () => appleHealthAvailable() && store()?.getItem(ENABLED_KEY) === '1'

/** Health Connect (Android) rather than Apple Health (iPhone): only the words differ. */
export const isHealthConnect = () => typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)

/** Turns it on: the Health dialog first. Resolves 'on', or why not. */
export async function enableAppleHealth(): Promise<'on' | 'denied' | 'unavailable' | 'install'> {
  const s = await callNative<{ status: string }>('OnHealth', 'status')
  // Android 13 and lower without (an up to date) Health Connect app: its store page
  if (s.status === 'missing' || s.status === 'update') {
    await callNative('OnHealth', 'openSettings').catch(() => {})
    return 'install'
  }
  if (s.status !== 'available') return 'unavailable'
  const r = await callNative<{ granted: boolean }>('OnHealth', 'requestPermissions')
  if (!r.granted) return 'denied'
  store()?.setItem(ENABLED_KEY, '1')
  return 'on'
}

/** Off on this phone. What is in Apple Health stays there (the person can delete it in Health). */
export function disableAppleHealth() {
  const s = store()
  if (!s) return
  s.removeItem(ENABLED_KEY)
  for (let i = s.length - 1; i >= 0; i--) {
    const k = s.key(i)
    if (k?.startsWith(WRITTEN_KEY)) s.removeItem(k)
  }
}

/**
 * Brings Apple Health up to date with this day, if the switch is on and the day changed since the
 * last write from this phone. Never throws: Apple Health is a copy, the diary is the record.
 */
export async function syncDayToHealth(day: Pick<Day, 'date' | 'totals' | 'drinks'>): Promise<'written' | 'removed' | 'skipped'> {
  if (!appleHealthEnabled() || !shouldWriteDay(day.date)) return 'skipped'
  const values = dayHealthValues(day)
  const fp = fingerprint(values)
  const s = store()
  if (s?.getItem(WRITTEN_KEY + day.date) === fp) return 'skipped'
  try {
    const empty = Object.keys(values).length === 0
    if (empty) await callNative('OnHealth', 'removeDay', { date: day.date })
    else await callNative('OnHealth', 'saveDay', { date: day.date, values })
    s?.setItem(WRITTEN_KEY + day.date, fp)
    return empty ? 'removed' : 'written'
  } catch {
    return 'skipped'
  }
}
