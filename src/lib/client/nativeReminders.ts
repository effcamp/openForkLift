// Supplement dose reminders in the iPhone app. A web view gets no web push, so the app schedules the
// reminders on the phone itself (@capacitor/local-notifications): one repeating notification per
// planned time and weekday, naming every supplement due then. They are rebuilt from the stack
// whenever it loads, so a changed schedule is picked up the next time the app shows it.
import { callNative, hasPlugin } from './native'
import type { StackItem } from './types'

/** Our notification ids live in their own range: base + weekday (0 = every day) × 1440 + minute. */
export const REMINDER_ID_BASE = 4_200_000
const ID_SPAN = 8 * 1440

export interface PlannedReminder {
  id: number
  title: string
  body: string
  /** Capacitor's weekday: 1 = Sunday … 7 = Saturday; absent = every day */
  schedule: { on: { hour: number; minute: number; weekday?: number }; allowWhileIdle: boolean }
}

const parseTime = (s: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s)
  if (!m) return null
  const hour = Number(m[1]), minute = Number(m[2])
  return hour < 24 && minute < 60 ? { hour, minute } : null
}

/**
 * The notifications for a stack: active items with a schedule; days [] means every day, otherwise
 * 0 = Sunday … 6 = Saturday as in SupplementSchedule. Supplements due at the same time on the same
 * day share one notification ("Creatine, Vitamin D").
 */
export function planSupplementReminders(items: Pick<StackItem, 'active' | 'schedule' | 'supplement'>[], title: string): PlannedReminder[] {
  const slots = new Map<string, { hour: number; minute: number; weekday?: number; names: string[] }>()
  for (const item of items) {
    if (!item.active || !item.schedule?.times.length) continue
    const name = item.supplement.name
    const days = item.schedule.days.length ? [...new Set(item.schedule.days)].filter((d) => d >= 0 && d <= 6) : [null]
    for (const time of item.schedule.times) {
      const at = parseTime(time)
      if (!at) continue
      for (const d of days) {
        const weekday = d === null ? undefined : d + 1
        const key = `${weekday ?? 0}-${at.hour}-${at.minute}`
        const slot = slots.get(key) ?? { ...at, weekday, names: [] }
        if (!slot.names.includes(name)) slot.names.push(name)
        slots.set(key, slot)
      }
    }
  }
  return [...slots.values()]
    .map((s) => ({
      id: REMINDER_ID_BASE + (s.weekday ?? 0) * 1440 + s.hour * 60 + s.minute,
      title,
      body: s.names.join(', '),
      schedule: { on: { hour: s.hour, minute: s.minute, ...(s.weekday ? { weekday: s.weekday } : {}) }, allowWhileIdle: true },
    }))
    .sort((a, b) => a.id - b.id)
    // iOS keeps at most 64 pending notifications per app; a stack needing more keeps the first 64
    .slice(0, 64)
}

export const isOurReminder = (id: number) => id >= REMINDER_ID_BASE && id < REMINDER_ID_BASE + ID_SPAN

export const nativeRemindersAvailable = () => hasPlugin('LocalNotifications')

/** Asks for notifications; true when the phone allows them. */
export async function allowNativeReminders(): Promise<boolean> {
  const r = await callNative<{ display: string }>('LocalNotifications', 'requestPermissions')
  return r.display === 'granted'
}

/** False only when Android says exact alarms are not allowed; iOS has no such setting. */
export async function exactAlarmsAllowed(): Promise<boolean> {
  try {
    const r = await callNative<{ exact_alarm?: string }>('LocalNotifications', 'checkExactNotificationSetting')
    return !r?.exact_alarm || r.exact_alarm === 'granted'
  } catch {
    return true
  }
}

/** Replaces what is scheduled with the plan (or with nothing, `on` false). Never throws. */
export async function syncNativeReminders(items: Pick<StackItem, 'active' | 'schedule' | 'supplement'>[], title: string, on: boolean): Promise<void> {
  if (!nativeRemindersAvailable()) return
  try {
    const pending = await callNative<{ notifications?: { id: number }[] }>('LocalNotifications', 'getPending')
    const ours = (pending.notifications ?? []).filter((n) => isOurReminder(Number(n.id)))
    if (ours.length) await callNative('LocalNotifications', 'cancel', { notifications: ours.map((n) => ({ id: Number(n.id) })) })
    if (!on) return
    const plan = planSupplementReminders(items, title)
    if (!plan.length) return
    // Android: an exact alarm the phone does not allow makes the plugin open the system's "Alarms &
    // reminders" page on every schedule. The Google Play build has no USE_EXACT_ALARM (Play keeps
    // it for alarm apps), so there, from Android 13 on, the reminders are inexact instead.
    const exact = await exactAlarmsAllowed()
    await callNative('LocalNotifications', 'schedule', { notifications: exact ? plan : plan.map((n) => ({ ...n, isExactNotification: false })) })
  } catch {
    // no permission or a refused schedule: the reminders row says so when it is switched on
  }
}
