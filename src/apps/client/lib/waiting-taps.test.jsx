// @vitest-environment happy-dom

/* What is tapped on the workout's notification and the Home Screen widget while the app is closed is in the workout before
   the app decides that it was forgotten, once, and not lost when the workout has ended meanwhile. Real modules: the store
   and its save, the finish, lib/live-activity.ts, widget-logger.ts and forgotten-phone.ts, started as App.tsx does. Mocked:
   the plugins, with the queues and the notifications the phone keeps while the app is closed. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openPhone, savedIn } from '../test/utils/saved.ts'

const { h, queue } = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  const h = { files: new Map(), at: null, card: [], widget: [], kept: new Map(), shade: new Set(), noAck: false, noDrain: false }
  // The taps the phone keeps on one side, `card` or `widget`.
  const queue = name => ({
    drain: async () => {
      if (h.noDrain) throw new Error('bridge')
      return { events: structuredClone(h[name]) }
    },
    ack: async ({ ids }) => {
      if (h.noAck) await new Promise(() => {}) // killed before it let go
      h[name] = h[name].filter(e => !ids.includes(e.id))
    },
    addListener: async () => ({ remove() {} }),
  })
  return { h, queue }
})
vi.mock('@capacitor/filesystem', async () => (await import('../test/utils/phone-files.ts')).phoneFiles(h))
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }))
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    cancel: async ({ notifications }) => { for (const { id } of notifications) if (!h.shade.has(id)) h.kept.delete(id) },
    checkPermissions: async () => ({ display: 'granted' }),
    requestPermissions: async () => ({ display: 'granted' }),
    registerActionTypes: async () => {},
    schedule: async ({ notifications }) => { for (const n of notifications) { h.kept.set(n.id, n); h.shade.delete(n.id) } },
    getByIds: async ({ ids }) => ({ notifications: ids.map(id => h.kept.get(id)).filter(Boolean) }),
    removeDeliveredNotificationsById: async ({ ids }) => { for (const id of ids) { h.shade.delete(id); h.kept.delete(id) } },
    addListener: async (_, fn) => { h.act = fn; return { remove() {} } },
  },
}))
vi.mock('@capacitor/core', async () => {
  const files = (await import('../test/utils/phone-files.ts')).pluginsWith(h)
  const plugins = {
    LiveActivity: { ...queue('card'), status: async () => ({ supported: true, allowed: true }), update: async () => ({ shown: true }), end: async () => {} },
    WidgetBridge: { ...queue('widget'), write: async () => {} },
  }
  return { Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true }, registerPlugin: name => plugins[name] ?? files(name) }
})

const MIN = 60000
const T0 = Date.UTC(2026, 11, 22, 17, 0)
const ASK = 3100
const settle = () => new Promise(r => setTimeout(r, 60))
const row = (over = {}) => ({ w: 60, r: 8, done: false, ...over })
const running = () => ({
  id: 'w1', d: '2026-12-22', start: T0 - 5 * MIN, cur: 0, name: 'Push', routineIds: [],
  entries: [
    { id: '0025', target: { mode: 'reps', restSec: 90 }, sets: [row({ done: true, at: T0 }), row(), row(), row()] },
    { id: '0043', target: { mode: 'reps', restSec: 90 }, sets: [row({ w: 100 }), row({ w: 100 })] },
  ],
})
let n = 0
const tap = (min, setIdx, over = {}) => ({ id: 'tap-' + ++n, type: 'setDone', wid: 'w1', exId: '0025', entryIdx: 0, setIdx, at: T0 + min * MIN, ...over })

let app = null
/** The app's process started at `min` minutes after the last set it knows. `part`: put in its save first. */
async function open(min, part) {
  vi.setSystemTime(T0 + min * MIN)
  const useStore = await openPhone(h.files, part)
  const { useUI } = await import('../store/useUI.ts')
  const L = await import('./live-activity.ts')
  const W = await import('./widget-logger.ts')
  const F = await import('./forgotten-phone.ts')
  const taps = await import('./waiting-taps.ts')
  const { awayActions } = await import('../views/workout/screen/use-live-actions.ts')
  const { finishWorkoutNow } = await import('../sheets.tsx')
  await useStore.getState().boot()
  const asked = []
  const stops = [
    L.bindAwayActions(awayActions),
    F.startForgotten({
      useStore, useUI, finish: o => finishWorkoutNow(o),
      openPrompt: p => { asked.push(p.state); return { close() {} } },
      takeTaps: () => taps.takeWaitingTaps(useStore.getState),
    }),
  ]
  // Later than the look at the start, as in the app.
  stops.push(await W.startWidgetActions({ useStore }), await L.startLiveActivitySync({ useStore, useUI }))
  await settle()
  app = { useStore, useUI, asked, L, W, F, S: () => useStore.getState().S, stop: () => { for (const s of stops) s?.(); useUI.getState().stopRest(); useStore.setState({ user: null, ready: false }) } }
  return app
}
/** Killed: nothing of it runs on, and what the phone keeps stays. */
const kill = () => { app?.stop(); app = null }
const DEF = async () => structuredClone((await import('../store/useStore.ts')).DEF)
const startWith = async (S = {}) => ({ guest: true, S: { ...(await DEF()), active: running(), ...S } })
const doneAt = w => w.entries.flatMap(e => e.sets.filter(s => s.done).map(s => (s.at - T0) / MIN))
const savedS = () => savedIn(h.files).S

beforeEach(() => {
  localStorage.clear()
  Object.assign(h, { card: [], widget: [], noAck: false, noDrain: false, at: null })
  for (const m of [h.files, h.kept, h.shade]) m.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(async () => { await settle(); kill(); vi.useRealTimers() })

/** The question planned by the app while it ran, gone out while it was closed. */
const askedWhileClosed = min => {
  localStorage.setItem('gym_forgotten_state_v1', JSON.stringify({ wid: 'w1', askedAt: 0, snoozeAt: 0, notifyAt: T0 + min * MIN }))
  h.kept.set(ASK, { id: ASK, extra: { forgotten: 'w1', askMin: 45, at: T0 + min * MIN } })
  h.shade.add(ASK)
}

describe('taps that wait while the app is closed', { timeout: 30000 }, () => {
  it('are in the workout before it is found forgotten, also without the workout screen', async () => {
    askedWhileClosed(45)
    h.kept.get(ASK).extra.at = T0 + 66.5 * MIN // moved by the phone with the last tap (ForgottenAsk.java)
    h.card = [tap(10, 1), tap(20, 2)]
    await open(80, await startWith())
    expect(app.S().active).toBe(null)
    expect(app.S().workouts).toHaveLength(1)
    expect(app.S().workouts[0].autoEnded).toBe('idle')
    expect(doneAt(app.S().workouts[0])).toEqual([0, 10, 20])
    expect(h.card).toEqual([])
    expect(doneAt(savedS().workouts[0])).toEqual([0, 10, 20])
  })

  it('count as activity at the time of the tap: who trains by the notification is not asked, and the workout goes on', async () => {
    askedWhileClosed(45)
    h.card = [tap(12, 1), tap(24, 2), tap(36, 3), tap(48, 0, { exId: '0043', entryIdx: 1 }), tap(74, 1, { exId: '0043', entryIdx: 1 })]
    await open(75, await startWith())
    expect(app.S().active?.id).toBe('w1')
    expect(doneAt(app.S().active)).toEqual([0, 12, 24, 36, 48, 74])
    expect(app.asked).toEqual([])
  })

  it('from the widget count too', async () => {
    askedWhileClosed(45)
    h.widget = [tap(40, 1, { w: 62.5, r: 6, sec: null }), tap(70, 2)]
    await open(75, await startWith())
    expect(doneAt(app.S().active)).toEqual([0, 40, 70])
    expect(app.S().active.entries[0].sets[1]).toMatchObject({ w: 62.5, r: 6 })
    expect(app.asked).toEqual([])
    expect(h.widget).toEqual([])
  })

  it('the numbers changed on the notification go with the set', async () => {
    h.card = [tap(10, 1, { type: 'adjust', field: 'w', value: 65 }), tap(11, 1)]
    await open(12, await startWith())
    expect(app.S().active.entries[0].sets[1]).toMatchObject({ w: 65, done: true, at: T0 + 11 * MIN })
  })

  it('start the rest that is still running', async () => {
    h.card = [tap(10, 1)]
    await open(10.5, await startWith())
    expect(app.useUI.getState().timer).toMatchObject({ endsAt: T0 + 11.5 * MIN })
  })

  it('a workout nobody touched still ends by itself, and its question leaves the notifications', async () => {
    askedWhileClosed(45)
    await open(60, await startWith())
    expect(app.S().active).toBe(null)
    expect(doneAt(app.S().workouts[0])).toEqual([0])
    expect(h.shade.has(ASK)).toBe(false)
  })

  it('a question the phone moved with the last tap, and nobody answered, ends it at once', async () => {
    askedWhileClosed(45)
    h.kept.get(ASK).extra.at = T0 + 76.5 * MIN
    h.card = [tap(30, 1)]
    await open(90, await startWith())
    expect(app.S().active).toBe(null)
    expect(doneAt(app.S().workouts[0])).toEqual([0, 30])
    expect(app.asked).toEqual([])
  })

  it('that cannot be read keep the workout from ending', async () => {
    askedWhileClosed(45)
    h.kept.get(ASK).extra.at = T0 + 56.5 * MIN
    h.noDrain = true
    h.card = [tap(10, 1)]
    await open(80, await startWith())
    expect(app.S().active?.id).toBe('w1')
    h.noDrain = false
    app.F.checkForgotten()
    await settle()
    expect(doneAt(app.S().workouts[0])).toEqual([0, 10])
  })

  it('"Finish" on the question takes them in first', async () => {
    await open(30, await startWith())
    h.card = [tap(20, 1)]
    h.act({ actionId: 'finish', notification: { id: ASK } })
    await settle()
    expect(doneAt(app.S().workouts[0])).toEqual([0, 20])
  })
})

describe('a tap is taken in once', { timeout: 30000 }, () => {
  const addSet = () => ({ id: 'add', type: 'addSet', wid: 'w1', exId: '0025', entryIdx: 0, at: T0 + 5 * MIN })

  it('when the app is killed after the save, before the queue let go of it', async () => {
    h.noAck = true
    h.card = [addSet()]
    await open(6, await startWith())
    expect(savedS().active.entries[0].sets).toHaveLength(5)
    kill()
    h.noAck = false
    expect(h.card).toHaveLength(1)
    await open(7)
    expect(app.S().active.entries[0].sets).toHaveLength(5)
    expect(h.card).toEqual([])
  })

  it('and not lost when it is killed before the save', async () => {
    const part = await startWith()
    h.card = [addSet(), tap(5, 1)]
    h.widget = [tap(5, 2)]
    // The write under way never ends.
    const never = new Promise(() => {})
    app = null
    const opening = open(6, part)
    h.at = step => (step === 'write' ? never : undefined)
    await opening
    expect(doneAt(app.S().active)).toEqual([0, 5, 5])
    expect(h.card).toHaveLength(2)
    expect(h.widget).toHaveLength(1)
    kill()
    h.at = null
    await open(7)
    expect(app.S().active.entries[0].sets).toHaveLength(5)
    expect(doneAt(app.S().active)).toEqual([0, 5, 5])
    expect(doneAt(savedS().active)).toEqual([0, 5, 5])
    expect([h.card, h.widget]).toEqual([[], []])
  })
})

describe('a tap for a workout that has ended', { timeout: 30000 }, () => {
  const ended = (over = {}) => ({ ...running(), cur: undefined, end: T0 + 2 * MIN, prs: [], vol: 480, ...over })

  it('goes into that workout when it is clear which set', async () => {
    h.card = [tap(10, 1, { type: 'adjust', field: 'w', value: 65 }), tap(10, 1)]
    h.widget = [tap(12, 2, { w: 70, r: 5 })]
    await open(15, await startWith({ active: null, workouts: [ended()] }))
    const [w] = app.S().workouts
    expect(doneAt(w)).toEqual([0, 10, 12])
    expect(w.entries[0].sets[1]).toMatchObject({ w: 65, r: 8 })
    expect(w.entries[0].sets[2]).toMatchObject({ w: 70, r: 5 })
    expect(w.vol).toBe(60 * 8 + 65 * 8 + 70 * 5)
    expect(w.end).toBe(T0 + 12 * MIN)
    expect(app.useStore.getState().setAsideList().pieces).toEqual([])
    expect([h.card, h.widget]).toEqual([[], []])
  })

  it('goes into the workout that Reopen brings back as well', async () => {
    askedWhileClosed(45)
    await open(60, await startWith())
    h.card = [tap(50, 1)]
    await app.L.drainLiveEvents()
    expect(doneAt(app.S().workouts[0])).toEqual([0, 50])
    const { reopenWorkout } = await import('../sheets/FinishWorkout.tsx')
    reopenWorkout('w1')
    expect(doneAt(app.S().active)).toEqual([0, 50])
  })

  it('is left alone when the set is in it already', async () => {
    h.card = [tap(10, 0)]
    await open(15, await startWith({ active: null, workouts: [ended()] }))
    expect(app.S().workouts[0].entries[0].sets[0].at).toBe(T0)
    expect(app.useStore.getState().setAsideList().pieces).toEqual([])
  })

  it.each([
    ['the workout is not there', () => []],
    ['the exercise is not in it', () => [ended({ entries: [running().entries[1]] })]],
    ['the exercise is somewhere else in it, so it may be another of the same', () => [ended({ entries: [running().entries[1], running().entries[0]] })]],
    ['the exercise is in it twice', () => [ended({ entries: [running().entries[0], running().entries[0]] })]],
    ['some of its sets were cut', () => [ended({ entries: [{ ...running().entries[0], cut: 1 }] })]],
  ])('is kept aside, and said, when %s', async (_, workouts) => {
    const before = workouts()
    h.card = [tap(10, 1, { type: 'adjust', field: 'w', value: 65 }), tap(10, 1)]
    h.widget = [tap(12, 2, { w: 70, r: 5 })]
    await open(15, await startWith({ active: null, workouts: before }))
    expect(app.S().workouts.map(doneAt)).toEqual(before.map(doneAt))
    const { pieces } = app.useStore.getState().setAsideList()
    expect(pieces.map(p => p.data.at)).toEqual(expect.arrayContaining([T0 + 10 * MIN, T0 + 12 * MIN]))
    expect(pieces).toHaveLength(2)
    expect(pieces.find(p => p.data.setIdx === 1).data.changed).toEqual([{ field: 'w', value: 65 }])
    expect(app.useUI.getState().toastMsg ?? JSON.stringify(app.useUI.getState().toasts ?? '')).toMatch(/kept in Settings/)
    // The phone lets go of them once what is kept is on disk for sure.
    expect([h.card.length, h.widget.length]).toEqual([1, 1])
    vi.setSystemTime(T0 + 17 * MIN)
    await app.L.drainLiveEvents()
    await app.W.drainWidgetEvents()
    expect([h.card, h.widget]).toEqual([[], []])
    expect(app.useStore.getState().setAsideList().pieces).toHaveLength(2)
  })

  it('is kept aside again when the app was killed before the storage was on disk', async () => {
    h.card = [tap(10, 1)]
    await open(15, await startWith({ active: null, workouts: [] }))
    kill()
    localStorage.removeItem('gym_set_aside')
    await open(16)
    expect(app.useStore.getState().setAsideList().pieces).toHaveLength(1)
    expect(h.card).toHaveLength(1)
  })

  it('does not keep the next workout from ending by itself', async () => {
    h.widget = [tap(-200, 1, { wid: 'w0' })]
    askedWhileClosed(45)
    await open(60, await startWith())
    expect(app.S().active).toBeNull()
  })
})
