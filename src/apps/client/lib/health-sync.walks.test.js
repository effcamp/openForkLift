import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// #594: walks another app saved to Health Connect, kept on the phone until Home has an answer.
const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { files: new Map(), saves: 0, calls: [], at: () => {}, granted: true, allowed: true, records: [], numbers: {}, fail: false }
})
vi.mock('@capacitor/app', () => ({ App: { addListener: () => ({ remove() {} }) } }))
vi.mock('@capacitor/core', async () => { const { saveFilePlugin } = await import('../test/utils/phone-files.ts'); return {
  Capacitor: { getPlatform: () => 'android' },
  registerPlugin: name => name === 'SaveFile' ? saveFilePlugin(h) : ({
    status: async () => ({ status: 'available', granted: false }),
    requestPermissions: async arg => { h.calls.push(['request', arg.read]); return { read: { exercise: h.granted } } },
    readWorkouts: async arg => { h.calls.push(['readWorkouts', arg.since]); return { records: h.records } },
    readWalk: async arg => {
      h.calls.push(['readWalk', arg])
      if (h.fail) throw new Error('no')
      return { allowed: h.allowed, ...(h.allowed ? h.numbers : {}) }
    },
  }),
} })

const NOW = new Date(2026, 10, 12, 20, 0).getTime()
const DAY = 86400e3
const walk = (hoursAgo, min = 30, more = {}) => ({ id: 'r' + hoursAgo, sport: 'walk', title: 'Walk', start: NOW - hoursAgo * 3600e3, end: NOW - hoursAgo * 3600e3 + min * 60e3, origin: 'com.watch.app', ...more })
const reads = kind => h.calls.filter(c => c[0] === kind)

let hs, S, applied
const getState = () => S
const apply = fn => { applied++; fn(S) }
const file = () => hs.loadHealth()
const read = after => hs.readHealth(getState, { force: true, now: NOW + after * 60e3, apply })
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.resetModules()
  h.files.clear(); h.calls = []; h.granted = true; h.allowed = true; h.fail = false
  h.records = [walk(10)]; h.numbers = { kcal: 121, km: 2.4 }
  S = { unit: 'kg', workouts: [], bodyweight: [], activities: {} }
  applied = 0
  hs = await import('./health-sync.ts')
})
afterEach(() => { vi.useRealTimers() })

describe('walks from Health Connect', () => {
  it('wait in the phone’s file with what the watch measured, and change nothing in the log', async () => {
    await hs.enableRead('sport', getState, { apply })
    expect(reads('request')).toEqual([['request', ['exercise']]])
    expect((await file()).walks).toEqual([{ start: walk(10).start, end: walk(10).end, d: '2026-11-12', read: NOW, origin: 'com.watch.app', title: 'Walk', kcal: 121, km: 2.4 }])
    expect(S.activities).toEqual({})
    expect(applied).toBe(0)
  })

  it('are not read while the switch is off, and gone when it is turned off', async () => {
    h.granted = false
    expect((await hs.enableRead('sport', getState, { apply })).reason).toBe('denied')
    expect(reads('readWorkouts')).toEqual([])
    h.granted = true
    await hs.enableRead('sport', getState, { apply })
    await hs.disableRead('sport')
    expect((await file()).walks).toEqual([])
  })

  it('follow what the watch app changes, deletes or saves late', async () => {
    await hs.enableRead('sport', getState, { apply })
    h.records = [walk(10, 45), walk(150, 20)] // longer now, and one from six days ago turned up
    await read(5)
    expect((await file()).walks.map(w => (w.end - w.start) / 60e3)).toEqual([45, 20])
    expect(reads('readWorkouts').at(-1)[1]).toBeLessThanOrEqual(NOW + 5 * 60e3 - 7 * DAY)
    h.records = []
    await read(10)
    expect((await file()).walks).toEqual([])
  })

  it('are measured again until they are a day old: the watch may send its minutes later', async () => {
    h.numbers = {}
    await hs.enableRead('sport', getState, { apply })
    h.numbers = { kcalWithRest: 90, km: 1 }
    await read(5)
    expect((await file()).walks[0]).toMatchObject({ kcalWithRest: 90, km: 1 })
    h.numbers = { kcal: 121, km: 2.4 }
    await read(25 * 60)
    const last = (await file()).walks[0]
    expect(last).toMatchObject({ kcal: 121, km: 2.4 })
    expect(last).not.toHaveProperty('kcalWithRest')
    await read(25 * 60 + 5)
    expect(reads('readWalk')).toHaveLength(3)
    expect((await file()).walks[0].kcal).toBe(121)
  })

  it('keep their numbers once they have an answer, for an Undo', async () => {
    await hs.enableRead('sport', getState, { apply })
    const { refuseWalk } = await import('./walks.ts')
    refuseWalk(S, (await file()).walks[0], NOW)
    await read(5)
    expect(reads('readWalk')).toHaveLength(1)
    expect((await file()).walks[0].kcal).toBe(121)
  })

  it('work without calories: not allowed, or the reading fails', async () => {
    h.allowed = false
    await hs.enableRead('sport', getState, { apply })
    expect(await file()).toMatchObject({ walkNumbers: false, readError: null })
    expect((await file()).walks[0]).not.toHaveProperty('kcal')
    h.fail = true
    await read(5)
    expect((await file()).walks).toHaveLength(1)
    expect((await file()).readError).toBeNull()
  })

  it('ask for calories on their own, once, and then have them', async () => {
    h.allowed = false
    await hs.enableRead('sport', getState, { apply })
    h.allowed = true
    await hs.askWalkNumbers(getState)
    expect(reads('request').at(-1)[1]).toEqual(['totalCalories', 'activeCalories', 'distance'])
    expect(await file()).toMatchObject({ walkAsked: true, walkNumbers: true })
    expect((await file()).walks[0].kcal).toBe(121)
  })

  it('are not measured once they have an answer', async () => {
    const { walksFromHealth, refuseWalk } = await import('./walks.ts')
    refuseWalk(S, walksFromHealth(h.records, NOW)[0], NOW)
    await hs.enableRead('sport', getState, { apply })
    expect(reads('readWalk')).toEqual([])
  })
})
