// The server's side of the iPhone app (lib/client/native.ts and what uses it): the bridge, Apple
// Health values, dose reminders and the native scanner's formats. No phone needed: the bridge is
// a stand-in on globalThis.window.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callNative, hasPlugin, isNativeApp } from '@/lib/client/native'
import { dayHealthValues, fingerprint, shouldWriteDay, syncDayToHealth } from '@/lib/client/appleHealth'
import { isOurReminder, planSupplementReminders, REMINDER_ID_BASE, syncNativeReminders } from '@/lib/client/nativeReminders'
import { fromNativeFormat, scanCancelled } from '@/lib/client/nativeScan'

type Call = { plugin: string; method: string; options?: object }

function fakeApp(plugins: string[], answer: (c: Call) => unknown = () => ({})) {
  const calls: Call[] = []
  const store = new Map<string, string>()
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size },
  }
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('window', {
    Capacitor: {
      isNativePlatform: () => true,
      PluginHeaders: plugins.map((name) => ({ name, methods: [] })),
      nativePromise: async (plugin: string, method: string, options?: object) => {
        calls.push({ plugin, method, options })
        return answer({ plugin, method, options })
      },
    },
  })
  return { calls, store }
}

afterEach(() => vi.unstubAllGlobals())

describe('the bridge', () => {
  it('is nothing outside the app', async () => {
    expect(isNativeApp()).toBe(false)
    expect(hasPlugin('OnHealth')).toBe(false)
    await expect(callNative('OnHealth', 'status')).rejects.toThrow(/not available/)
  })

  it('knows the app by its user agent before the bridge is there', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 openNutritionApp/1' })
    expect(isNativeApp()).toBe(true)
  })

  it('calls a plugin the app has and answers its plain data', async () => {
    const app = fakeApp(['OnServer'], () => ({ url: 'https://food.example.org' }))
    expect(hasPlugin('OnServer')).toBe(true)
    expect(hasPlugin('OnHealth')).toBe(false)
    await expect(callNative('OnServer', 'get')).resolves.toEqual({ url: 'https://food.example.org' })
    expect(app.calls).toEqual([{ plugin: 'OnServer', method: 'get', options: {} }])
  })
})

const day = (date: string, totals: Record<string, number>, ml = 0) => ({
  date,
  totals: { combined: { totals, flags: {}, missing: {}, count: 1 } } as never,
  drinks: { ml } as never,
})

describe('Apple Health', () => {
  it('takes energy, the macros and the water, leaves unknown out', () => {
    expect(dayHealthValues(day('2026-10-20', { energy: 2140.04, protein: 151.26, carbohydrate: 210, fat: 70, saturated_fat: 20, vitamin_c: 90 }, 1750.4))).toEqual({
      energy: 2140, protein: 151.3, carbohydrate: 210, fat: 70, saturatedFat: 20, water: 1750,
    })
    expect(dayHealthValues(day('2026-10-20', {}))).toEqual({})
  })

  it('fingerprints values regardless of key order', () => {
    expect(fingerprint({ a: 1, b: 2 })).toBe(fingerprint({ b: 2, a: 1 }))
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }))
  })

  it('never writes a planned day', () => {
    expect(shouldWriteDay('2026-10-20', '2026-10-20')).toBe(true)
    expect(shouldWriteDay('2026-10-19', '2026-10-20')).toBe(true)
    expect(shouldWriteDay('2026-10-21', '2026-10-20')).toBe(false)
    expect(shouldWriteDay('nonsense', '2026-10-20')).toBe(false)
  })

  it('writes a changed day once, removes an emptied one, and does nothing while off', async () => {
    const app = fakeApp(['OnHealth'])
    const d = day('2020-01-02', { energy: 1800, protein: 120 })
    expect(await syncDayToHealth(d)).toBe('skipped') // switch off
    expect(app.calls).toEqual([])
    app.store.set('on.appleHealth', '1')
    expect(await syncDayToHealth(d)).toBe('written')
    expect(await syncDayToHealth(d)).toBe('skipped') // unchanged
    expect(await syncDayToHealth(day('2020-01-02', {}))).toBe('removed')
    expect(app.calls.map((c) => c.method)).toEqual(['saveDay', 'removeDay'])
    expect(app.calls[0].options).toEqual({ date: '2020-01-02', values: { energy: 1800, protein: 120 } })
  })

  it('tries again next time when Apple Health refused', async () => {
    let fail = true
    const app = fakeApp(['OnHealth'], () => { if (fail) throw new Error('permission') ; return {} })
    app.store.set('on.appleHealth', '1')
    const d = day('2020-01-03', { energy: 1500 })
    expect(await syncDayToHealth(d)).toBe('skipped')
    fail = false
    expect(await syncDayToHealth(d)).toBe('written')
  })
})

const item = (name: string, times: string[], days: number[] = [], active = true) => ({ active, schedule: { times, days, servings: 1 }, supplement: { name } as never })

describe('dose reminders on the phone', () => {
  it('one notification per time and weekday, naming everything due then', () => {
    const plan = planSupplementReminders([item('Creatine', ['08:00']), item('Vitamin D', ['08:00', '20:30']), item('Iron', ['08:00'], [1, 3]), item('Old', ['09:00'], [], false)], 'Supplements')
    expect(plan.map((p) => [p.schedule.on, p.body])).toEqual([
      [{ hour: 8, minute: 0 }, 'Creatine, Vitamin D'],
      [{ hour: 20, minute: 30 }, 'Vitamin D'],
      [{ hour: 8, minute: 0, weekday: 2 }, 'Iron'],
      [{ hour: 8, minute: 0, weekday: 4 }, 'Iron'],
    ])
    expect(new Set(plan.map((p) => p.id)).size).toBe(plan.length)
    expect(plan.every((p) => isOurReminder(p.id) && p.title === 'Supplements')).toBe(true)
  })

  it('skips broken times and keeps to the 64 iOS allows', () => {
    expect(planSupplementReminders([item('X', ['25:00', 'noon', '7:05'])], 'S').map((p) => p.schedule.on)).toEqual([{ hour: 7, minute: 5 }])
    const times = Array.from({ length: 20 }, (_, i) => `${String(i).padStart(2, '0')}:00`)
    expect(planSupplementReminders([item('X', times, [0, 1, 2, 3, 4, 5, 6])], 'S')).toHaveLength(64)
  })

  it('replaces only its own notifications', async () => {
    const app = fakeApp(['LocalNotifications'], (c) => (c.method === 'getPending' ? { notifications: [{ id: 7 }, { id: REMINDER_ID_BASE + 480 }] } : {}))
    await syncNativeReminders([item('Creatine', ['08:00'])], 'Supplements', true)
    expect(app.calls.map((c) => c.method)).toEqual(['getPending', 'cancel', 'checkExactNotificationSetting', 'schedule'])
    expect(app.calls[1].options).toEqual({ notifications: [{ id: REMINDER_ID_BASE + 480 }] })
    app.calls.length = 0
    await syncNativeReminders([item('Creatine', ['08:00'])], 'Supplements', false)
    expect(app.calls.map((c) => c.method)).toEqual(['getPending', 'cancel'])
  })
})

describe('exact alarms (Android)', () => {
  const exactFlags = async (answer: unknown) => {
    const app = fakeApp(['LocalNotifications'], (c) => (c.method === 'checkExactNotificationSetting' ? answer : {}))
    await syncNativeReminders([item('Creatine', ['08:00', '20:00'])], 'Supplements', true)
    const sched = app.calls.find((c) => c.method === 'schedule')?.options as { notifications: { isExactNotification?: boolean }[] }
    return sched.notifications.map((n) => n.isExactNotification)
  }

  it('asks for nothing exact when the phone does not allow it (the Play build, Android 13+)', async () => {
    expect(await exactFlags({ exact_alarm: 'denied' })).toEqual([false, false])
    expect(await exactFlags({ exact_alarm: 'prompt' })).toEqual([false, false])
  })

  it('stays exact where it is allowed, and on iOS, which has no such setting', async () => {
    expect(await exactFlags({ exact_alarm: 'granted' })).toEqual([undefined, undefined])
    expect(await exactFlags({})).toEqual([undefined, undefined])
  })
})

describe('native scanner', () => {
  it('maps ML Kit formats and tells a cancel from an error', () => {
    expect(fromNativeFormat('EAN_13')).toBe('ean_13')
    expect(fromNativeFormat('UPC_E')).toBe('upc_e')
    expect(fromNativeFormat('QR_CODE')).toBe('unknown')
    expect(fromNativeFormat(undefined)).toBe('unknown')
    expect(scanCancelled(new Error('scan canceled.'))).toBe(true)
    expect(scanCancelled(new Error('camera permission denied'))).toBe(false)
  })
})

beforeEach(() => vi.unstubAllGlobals())
