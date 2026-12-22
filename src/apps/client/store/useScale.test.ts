// @vitest-environment happy-dom
// The scale's store against a made-up plugin: what it asks of the phone and when, what of a weigh-in
// is shown, and that nothing of it is kept. The Bluetooth side is ScaleSessionTest.java's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScaleEvents, ScaleState } from '../lib/scale.ts'
import type * as Store from './useScale.ts'

const m = vi.hoisted(() => ({
  android: true,
  plugin: true,
  file: null as unknown,
  saved: [] as unknown[],
  asked: [] as string[],
  listens: [] as unknown[],
  state: { supported: true, permission: 'granted', bluetooth: true, where: 'off' } as ScaleState,
  /** What a tap on Android's question makes of the permission. */
  answer: 'granted' as ScaleState['permission'],
  on: {} as Partial<ScaleEvents>
}))
vi.mock('../lib/platform-now.ts', () => ({ platformNow: () => (m.android ? 'android' : null) }))
vi.mock('../lib/mobile.ts', () => ({
  MOBILE: true,
  readJsonFile: async () => m.file,
  saveJsonFile: async (_: string, v: unknown) => {
    m.saved.push(v)
    return true
  }
}))
vi.mock('@capacitor/core', () => {
  const step = (name: string, where?: ScaleState['where']) => async () => {
    m.asked.push(name)
    if (where) m.state = { ...m.state, where }
    return m.state
  }
  const p = {
    state: async () => m.state,
    allow: async () => {
      m.asked.push('allow')
      m.state = { ...m.state, permission: m.answer }
      return m.state
    },
    enableBluetooth: async () => {
      m.asked.push('bluetooth')
      m.state = { ...m.state, bluetooth: true }
      return m.state
    },
    find: step('find', 'searching'),
    listen: async (o: unknown) => {
      m.listens.push(o)
      return step('listen', 'listening')()
    },
    stop: step('stop', 'off'),
    clear: step('clear'),
    details: async () => ({ text: '', phone: 'Phone' }),
    addListener: async (e: keyof ScaleEvents, f: never) => {
      m.on[e] = f
    }
  }
  return { registerPlugin: () => p, Capacitor: { isPluginAvailable: () => m.plugin } }
})

const MINE = { address: '00:11:22:33:44:55', name: 'QN-Scale', kind: 'qn' }
const WHO = { male: true, age: 40, heightCm: 180 }
let s: typeof Store
const context = (over: object = {}) =>
  s.setScaleContext({ paused: false, unit: 'kg', person: WHO, weighIns: undefined, user: 'a', ...over })
const flush = () => vi.advanceTimersByTimeAsync(0)
const start = async (file: unknown, over: object = {}) => {
  m.file = file
  await s.loadScale()
  // A page that starts anew lets go of what the one before may have left running.
  expect(m.asked.splice(0)).toEqual(s.useScale.getState().on ? ['stop'] : [])
  context(over)
  await flush()
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  Object.assign(m, {
    android: true,
    plugin: true,
    file: null,
    saved: [],
    asked: [],
    listens: [],
    on: {},
    answer: 'granted'
  })
  m.state = { supported: true, permission: 'granted', bluetooth: true, where: 'off' }
  s = await import('./useScale.ts')
})
afterEach(() => vi.useRealTimers())

describe('the switch off', () => {
  it('asks nothing of the phone, whatever happens in the app', async () => {
    await start(null)
    context({ paused: true })
    context({ unit: 'lb' })
    await flush()
    expect(m.asked).toEqual([])
    expect(m.on).toEqual({})
  })

  it('is what a file that cannot be read means', async () => {
    await start({ on: 'yes', scale: 3 })
    expect(s.useScale.getState()).toMatchObject({ on: false, scale: null })
    expect(m.asked).toEqual([])
  })

  it('stops at once and forgets the weigh-in, but not the scale', async () => {
    await start({ on: true, scale: MINE })
    m.on.reading?.({ kg: 80, ohm: 500 })
    await s.turnScale(false)
    expect(m.asked.at(-1)).toBe('stop')
    expect(s.useScale.getState()).toMatchObject({ card: null, last: null, scale: MINE })
    expect(m.saved.at(-1)).toEqual({ on: false, scale: MINE, display: 'kg' })
    m.on.reading?.({ kg: 80, ohm: 500 })
    expect(s.useScale.getState().card).toBeNull()
  })
})

describe('turning it on', () => {
  it('asks for nearby devices, looks, and listens to the one chosen', async () => {
    m.state.permission = 'ask'
    await start(null)
    await s.turnScale(true)
    await s.searchScale()
    expect(m.asked).toEqual(['allow', 'find'])
    m.on.found?.(MINE)
    m.on.found?.(MINE)
    expect(s.useScale.getState().found).toEqual([MINE])
    await s.chooseScale(MINE)
    expect(m.saved.at(-1)).toEqual({ on: true, scale: MINE, display: 'kg' })
    expect(m.listens).toEqual([{ address: MINE.address, kind: 'qn', display: 'kg', person: WHO }])
  })

  it('looks for nothing when the answer is no, and starts once it is allowed', async () => {
    m.state.permission = 'ask'
    m.answer = 'ask'
    await start(null)
    await s.turnScale(true)
    await s.searchScale()
    expect(m.asked).toEqual(['allow'])
    expect(s.useScale.getState().permission).toBe('ask')
    m.answer = 'granted'
    await s.allowScale()
    await s.searchScale()
    expect(m.asked).toEqual(['allow', 'allow', 'find'])
  })

  it('waits for Bluetooth', async () => {
    m.state.bluetooth = false
    await start(null)
    await s.turnScale(true)
    await s.searchScale()
    expect(m.asked).toEqual(['allow'])
    await s.enableBluetooth()
    await s.searchScale()
    expect(m.asked).toEqual(['allow', 'bluetooth', 'find'])
  })

  it('ends the search when the page is left, and forgets a scale', async () => {
    await start(null)
    await s.turnScale(true)
    await s.searchScale()
    await s.endSearch()
    expect(m.asked.at(-1)).toBe('stop')
    await s.chooseScale(MINE)
    await s.endSearch()
    expect(m.asked.at(-1)).toBe('listen')
    const page = s.useScale.subscribe(now => {
      if (now.scale) return
      page()
      void s.searchScale() // as the page does, at once
    })
    await s.forgetScale()
    await flush()
    expect(m.asked.slice(-2)).toEqual(['stop', 'find'])
    expect(m.saved.at(-1)).toEqual({ on: true, scale: null, display: 'kg' })
  })
})

describe('the start of the app', () => {
  it('listens by itself, without asking for anything', async () => {
    m.state.permission = 'ask' // taken away since
    await start({ on: true, scale: MINE })
    expect(m.asked).toEqual(['listen'])
  })

  it('does not while a workout runs, and stops when one starts', async () => {
    await start({ on: true, scale: MINE }, { paused: true })
    expect(m.asked).toEqual([])
    context()
    await flush()
    m.on.counting?.({ kg: 50 })
    expect(s.useScale.getState().card).toEqual({ is: 'counting', kg: 50 })
    context({ paused: true })
    await flush()
    expect(m.asked).toEqual(['listen', 'stop'])
    expect(s.useScale.getState().card).toBeNull()
    m.on.reading?.({ kg: 80, ohm: 500 }) // it was on its way
    expect(s.useScale.getState().card).toBeNull()
  })

  it('tells the plugin when the person changes, and not when nothing did', async () => {
    await start({ on: true, scale: MINE })
    context({ person: { ...WHO }, weighIns: [] })
    await flush()
    expect(m.listens).toHaveLength(1)
    context({ person: null })
    await flush()
    expect(m.listens[1]).toEqual({ address: MINE.address, kind: 'qn', display: 'kg' })
  })

  it('is not there in a browser or an older app', async () => {
    m.android = false
    await s.refreshScale()
    expect(s.useScale.getState().supported).toBe(false)
    expect(await s.scaleDetails()).toBeNull()
  })

  it('is not there in an app without the plugin', async () => {
    m.plugin = false
    await s.refreshScale()
    expect(s.useScale.getState().supported).toBe(false)
  })
})

describe("the unit on the scale's own display", () => {
  const told = () => m.listens.map(l => (l as { display: string }).display)

  it('is kg for a scale chosen before the setting, whatever the app shows', async () => {
    await start({ on: true, scale: MINE }, { unit: 'lb' })
    context({ unit: 'kg' })
    context({ unit: 'lb' })
    await flush()
    expect(told()).toEqual(['kg'])
  })

  it('is what was chosen for it, told at once and kept', async () => {
    await start({ on: true, scale: MINE })
    await s.setScaleDisplay('lb')
    expect(told()).toEqual(['kg', 'lb'])
    expect(m.saved).toEqual([{ on: true, scale: MINE, display: 'lb' }])
  })

  it('is read back at the next start', async () => {
    await start({ on: true, scale: MINE, display: 'lb' })
    expect(told()).toEqual(['lb'])
  })
})

describe('the card', () => {
  const card = () => s.useScale.getState().card
  const body = { fat: 20, bmi: 24.7 }
  beforeEach(() => start({ on: true, scale: MINE }))

  it('counts, shows the result, and goes away by itself', async () => {
    m.on.counting?.({ kg: 40 })
    m.on.counting?.({ kg: 79 })
    expect(card()).toEqual({ is: 'counting', kg: 79 })
    m.on.reading?.({ kg: 80, ohm: 500, body })
    expect(card()).toMatchObject({ is: 'reading', reading: { kg: 80, ohm: 500, body, mine: true } })
    m.on.gone?.()
    expect(card()?.is).toBe('reading')
    await vi.advanceTimersByTimeAsync(s.READING_MS)
    expect(card()).toBeNull()
    expect(s.useScale.getState().last?.kg).toBe(80)
    expect(m.saved).toEqual([])
  })

  it('shows somebody else their weight and nothing worked out for the wrong body', () => {
    context({ weighIns: [{ d: '2026-01-01', w: 60 }] })
    m.on.reading?.({ kg: 80, ohm: 500, body })
    expect(card()).toEqual({ is: 'reading', reading: { kg: 80, ohm: 0, mine: false, at: Date.now() } })
    expect(s.useScale.getState().last).not.toHaveProperty('body')
  })

  it('is not there for the next account', async () => {
    m.on.reading?.({ kg: 80, ohm: 500, body })
    context({ user: 'b' })
    await flush()
    expect(s.useScale.getState()).toMatchObject({ card: null, last: null })
    expect(m.asked.at(-1)).toBe('clear')
  })

  it('says so when the scale goes away in the middle', async () => {
    m.on.counting?.({ kg: 40 })
    m.on.gone?.()
    expect(card()).toEqual({ is: 'lost' })
    await vi.advanceTimersByTimeAsync(s.LOST_MS)
    expect(card()).toBeNull()
    m.on.gone?.()
    expect(card()).toBeNull()
  })

  it('says nothing about it when it was the app that went away', () => {
    m.on.counting?.({ kg: 40 })
    m.on.gone?.()
    m.on.state?.({ ...m.state, where: 'away' })
    expect(card()).toBeNull()
    m.on.reading?.({ kg: 80, ohm: 500 })
    m.on.state?.({ ...m.state, where: 'away' })
    expect(card()?.is).toBe('reading')
  })

  it('goes when nothing more comes', async () => {
    m.on.counting?.({ kg: 40 })
    await vi.advanceTimersByTimeAsync(s.COUNTING_MS)
    expect(card()).toBeNull()
  })

  it('stays away once put away, until the next person', () => {
    m.on.counting?.({ kg: 40 })
    s.dismissScaleCard()
    m.on.counting?.({ kg: 60 })
    m.on.reading?.({ kg: 80, ohm: 0 })
    m.on.reading?.({ kg: 80, ohm: 500 })
    expect(card()).toBeNull()
    expect(s.useScale.getState().last?.ohm).toBe(500)
    m.on.counting?.({ kg: 30 })
    expect(card()).toEqual({ is: 'counting', kg: 30 })
    m.on.reading?.({ kg: 81, ohm: 500 })
    s.dismissScaleCard()
    m.on.gone?.()
    m.on.reading?.({ kg: 80, ohm: 500 })
    expect(card()?.is).toBe('reading')
  })
})
