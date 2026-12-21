// Supplement and meal reminders on the phone (Settings, Reminders, Supplements and meals).
//
// What is due comes from core/food-reminders.ts; this file words it, says what a tap does, and hands
// the next two weeks to the phone (android/.../FoodReminders.java), which rings them with the app
// closed and sends their action itself:
//   - a dose: "Magnesium", "2 capsules, due at 21:30", Take takes it as the supplements screen
//     does (food.intakes.take, that dose of that day). Beside it are Snooze, for the
//     shortest length the supplement offers, and More, which asks for how long and shows the
//     others: the phone rings the same dose again after one, on its own (FoodReminders.java snooze);
//   - a meal with a planned meal in it: Log it logs the plan as the diary's planned row does
//     (food.savedMeals.log); a meal with none: a plain reminder that opens the meal.
// Each call carries a retry key of its own, so a tap the phone sends again (it found no
// connection, or its answer was lost) counts once. Before ringing, the phone asks the server
// whether the dose is taken or the meal logged already (`check`), so something done on another
// device does not ring.
//
// The settings are in the profile (lib/food-reminder-settings.ts). The app works the reminders out
// again whenever what they depend on changes, settings from another device included
// (components/FoodReminderSync.tsx).
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { CONTRACT } from '@forklift/contract/breaking'
import {
  dueDoses,
  dueMeals,
  REMINDER_MEALS,
  snoozeLengths,
  type DueDose,
  type DueMeal,
  type FoodReminderSettings,
  type ReminderMeal
} from '@forklift/core/food-reminders'
import type { DiaryDay, MealPlanItem, StackItem } from '@forklift/contract/food/types'
import { MOBILE } from './mobile.ts'
import { remoteAuth } from './api.ts'
import { plannedOn } from './food-plan.ts'
import { mealLabel } from './food-labels.ts'
import { servingUnitLabel } from './supplement-labels.ts'

export const anyMealOn = (s: FoodReminderSettings): boolean => REMINDER_MEALS.some(m => s.meals[m].on)

// ----------------------------------------------------------------- what the phone gets --

/** A call the phone makes for a tap: a tRPC procedure and its input. */
export interface ReminderCall {
  proc: string
  input: Record<string, unknown>
}
/** A reminder as FoodReminders.java takes it (FoodReminderPlan's comment). */
export interface NativeReminder {
  key: string
  date: string
  time: string
  title: string
  body: string
  link: string
  action: { label: string; calls: ReminderCall[] } | null
  /** the snooze lengths, shortest first: that one is Snooze, the others are behind More; none for a meal or with snooze off */
  snooze: { minutes: number; label: string }[]
  check:
    | { proc: string; input: Record<string, unknown>; kind: 'dose'; supplementId: string; time: string }
    | { proc: string; input: Record<string, unknown>; kind: 'meal'; slot: string }
}

export const doseKey = (supplementId: string, date: string, time: string): string =>
  `dose:${supplementId}:${date}:${time}`
export const mealKey = (slot: string, date: string): string => `meal:${slot}:${date}`

/** "2 capsules": the servings of a dose times what one serving is. */
export function doseAmount(servings: number, s: { servingQuantity: number; servingUnit: string }): string {
  const n = Math.round(servings * s.servingQuantity * 100) / 100
  return `${fmtNum(n)} ${servingUnitLabel(s.servingUnit, n)}`
}

/** A few names in a row: "Oats", "Oats and Shake", "Oats, Shake and Eggs". */
const names = (list: string[]): string =>
  list.length <= 1 ? (list[0] ?? '') : t('{0} and {1}', list.slice(0, -1).join(', '), list[list.length - 1] ?? '')

function doseReminder(d: DueDose, item: StackItem): NativeReminder {
  const s = item.supplement
  return {
    key: doseKey(d.supplementId, d.date, d.time),
    date: d.date,
    time: d.time,
    // The name alone, and the brand last: a phone cuts a long title, and the dose must not go with it.
    title: s.name,
    body: t('{0}, due at {1}', doseAmount(d.servings, s), d.time) + (s.brand ? ` · ${s.brand}` : ''),
    link: `forklift://food?open=supplements&date=${d.date}`,
    action: {
      label: t('Take'),
      calls: [
        {
          proc: 'food.intakes.take',
          input: {
            supplementId: d.supplementId,
            date: d.date,
            scheduledTime: d.time,
            servings: d.servings,
            key: `reminder:${d.supplementId}:${d.date}:${d.time}`
          }
        }
      ]
    },
    snooze: snoozeLengths(item.snooze).map(minutes => ({ minutes, label: t('{0} min', minutes) })),
    check: {
      proc: 'food.stack.list',
      input: { date: d.date },
      kind: 'dose',
      supplementId: d.supplementId,
      time: d.time
    }
  }
}

function mealReminder(d: DueMeal, mealName: string, saved: Map<string, string>): NativeReminder {
  const planned = d.planned.filter(id => saved.has(id))
  const base = {
    key: mealKey(d.slot, d.date),
    date: d.date,
    time: d.time,
    snooze: [],
    check: { proc: 'food.diary.day', input: { date: d.date }, kind: 'meal' as const, slot: d.slot }
  }
  if (!planned.length)
    return {
      ...base,
      title: t('Log your {0}', mealName.toLowerCase()),
      body: t('Nothing is logged for {0} yet today.', mealName.toLowerCase()),
      link: `forklift://food?open=add&meal=${d.slot}&date=${d.date}`,
      action: null
    }
  return {
    ...base,
    title: t('Did you have {0}?', names(planned.map(id => saved.get(id) ?? ''))),
    body: t('Planned for {0}. Log it from here, or tap to open the diary.', mealName.toLowerCase()),
    link: `forklift://food?date=${d.date}`,
    action: {
      label: t('Log it'),
      calls: planned.map(id => ({
        proc: 'food.savedMeals.log',
        input: { id, date: d.date, mealSlot: d.slot, key: `reminder:${id}:${d.date}:${d.slot}` }
      }))
    }
  }
}

/** What the reminders are worked out from: the server's answers, as the screens have them. */
export interface ReminderInputs {
  settings: FoodReminderSettings
  today: string
  /** the stack, with today's doses (null while supplement reminders are off or it is not read yet) */
  stack: StackItem[] | null
  /** the diary's meals and the meal plan, from the food settings */
  meals: { id: string; name: string }[]
  mealPlan: MealPlanItem[]
  /** saved meals by id: their names */
  savedMeals: { id: string; name: string }[]
  /** today's diary, with what waits to be sent (null while meal reminders are off) */
  day: DiaryDay | null
  now?: number
  tz?: string
}

/** What is handed over: the reminders of the next days, soonest first, and what ends one already rung. */
export interface Handover {
  reminders: NativeReminder[]
  /** done today: off the shade, and no longer snoozed */
  settled: string[]
  /** the doses scheduled, "supplementId:HH:MM", none with supplement reminders off: any other one snoozed does not ring again */
  doses: string[]
}

export function foodReminders(i: ReminderInputs): Handover {
  const w = { today: i.today, now: i.now ?? Date.now(), ...(i.tz ? { tz: i.tz } : {}) }
  const out: { at: number; r: NativeReminder }[] = []
  const settled: string[] = []
  const doses: string[] = []
  if (i.settings.supplements && i.stack) {
    const byId = new Map(i.stack.map(s => [s.supplementId, s]))
    for (const d of dueDoses(i.stack, w)) {
      const item = byId.get(d.supplementId)
      if (item) out.push({ at: d.at, r: doseReminder(d, item) })
    }
    for (const item of i.stack) {
      if (item.active) for (const time of item.schedule?.times ?? []) doses.push(`${item.supplementId}:${time}`)
      for (const d of item.today.doses) if (d.taken) settled.push(doseKey(item.supplementId, i.today, d.time))
    }
  }
  if (anyMealOn(i.settings) && i.day) {
    const logged = i.day.meals.filter(m => m.entries.length > 0).map(m => m.id)
    const saved = new Map(i.savedMeals.map(m => [m.id, m.name]))
    const due = dueMeals(i.settings, {
      ...w,
      meals: i.meals.map(m => m.id),
      loggedToday: logged,
      planned: (date: string, slot: ReminderMeal) =>
        plannedOn(i.mealPlan, date, i.today)
          .filter(p => p.slot === slot)
          .map(p => p.mealId)
    })
    for (const d of due) {
      const meal = i.meals.find(m => m.id === d.slot)
      if (meal) out.push({ at: d.at, r: mealReminder(d, mealLabel(meal), saved) })
    }
    for (const id of logged) if ((REMINDER_MEALS as readonly string[]).includes(id)) settled.push(mealKey(id, i.today))
  }
  return { reminders: out.sort((a, b) => a.at - b.at).map(x => x.r), settled, doses }
}

// ------------------------------------------------------------------- the phone --

interface FoodRemindersPlugin {
  set(
    o: Handover & {
      server: string
      headers: Record<string, string>
      contract: number
      texts: Record<string, string>
    }
  ): Promise<unknown>
  settle(o: { keys: string[] }): Promise<unknown>
  clear(): Promise<unknown>
}

// Handed out inside an object: a Capacitor plugin proxy answers `then` (lib/nudge-check.ts, #42).
let pluginP: Promise<{ p: FoodRemindersPlugin } | null> | null = null
const plugin = (): Promise<{ p: FoodRemindersPlugin } | null> =>
  (pluginP ??= (async () => {
    if (!MOBILE) return null
    const { Capacitor, registerPlugin } = await import('@capacitor/core')
    if (Capacitor.getPlatform() !== 'android') return null
    return { p: registerPlugin<FoodRemindersPlugin>('FoodReminders') }
  })().catch(() => null))

/** Hands the reminders to the phone. False off the phone, without a paired server, or when it failed. */
export async function armFoodReminders(r: Handover): Promise<boolean> {
  const pl = await plugin()
  const auth = remoteAuth()
  if (!pl) return false
  try {
    if (!auth) {
      await pl.p.clear()
      return false
    }
    await pl.p.set({
      server: auth.base,
      headers: auth.headers,
      contract: CONTRACT,
      texts: {
        saving: t('Saving…'),
        queued: t('Saved on the phone. It goes to your server once you are online.'),
        failed: t('Could not save this. Open ForkLift to do it there.'),
        snooze: t('Snooze'),
        more: t('More'),
        longer: t('Snooze for how long?'),
        // {0} is filled in on the phone, which knows the time only when it is tapped
        snoozed: t('Snoozed until {0}')
      },
      ...r
    })
    return true
  } catch {
    return false
  }
}

/**
 * A scheduled dose was taken in the app: off the shade, and it does not ring again if it was
 * snoozed. The handover says so too, but only of today, and a dose snoozed past midnight is
 * yesterday's.
 */
export async function doseSettled(supplementId: string, date: string, time: string): Promise<void> {
  const pl = await plugin()
  await pl?.p.settle({ keys: [doseKey(supplementId, date, time)] }).catch(() => {})
}

/** No more reminders on this phone. */
export async function clearFoodReminders(): Promise<void> {
  const pl = await plugin()
  await pl?.p.clear().catch(() => {})
}

// ------------------------------------------------------------- the permissions --

export type NotifyState = 'granted' | 'prompt' | 'denied' | 'unsupported'

/** Whether this phone lets the app show notifications, and ring them on the minute. */
export async function notifyState(): Promise<{ notify: NotifyState; exact: boolean | null }> {
  const pl = await plugin()
  if (!pl) return { notify: 'unsupported', exact: null }
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    const perm = await LocalNotifications.checkPermissions()
    const exact = await LocalNotifications.checkExactNotificationSetting().catch(() => null)
    const notify = perm.display === 'granted' ? 'granted' : perm.display === 'denied' ? 'denied' : 'prompt'
    return { notify, exact: exact ? exact.exact_alarm === 'granted' : null }
  } catch {
    return { notify: 'unsupported', exact: null }
  }
}

/** Asks for the notification permission (Android's dialog). True once it is granted. */
export async function askNotify(): Promise<boolean> {
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    return (await LocalNotifications.requestPermissions()).display === 'granted'
  } catch {
    return false
  }
}

/** Opens Android's "Alarms & reminders" screen for this app, where ringing on the minute is allowed. */
export async function askExact(): Promise<void> {
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    await LocalNotifications.changeExactNotificationSetting()
  } catch {
    /* not on this phone */
  }
}

export function _resetFoodReminders(): void {
  pluginP = null
}
