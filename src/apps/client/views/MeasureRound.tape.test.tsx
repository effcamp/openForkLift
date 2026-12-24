// @vitest-environment happy-dom
/* A round with the tape's button (#552), against a made-up plugin: what a press becomes, what it does not, the way back, and
   that the scale is left alone only as long. The Bluetooth side is TapeSessionTest.java's. */
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ScaleEvents, ScaleState } from '../lib/scale.ts'

const m = vi.hoisted(() => ({
  asked: [] as string[],
  round: 0,
  state: { supported: true, permission: 'granted', bluetooth: true, where: 'off' } as ScaleState,
  answer: 'granted' as ScaleState['permission'],
  on: {} as Partial<ScaleEvents>,
  copied: '',
  scale: null as unknown
}))
vi.mock('../lib/api.ts', async importOriginal => ({
  ...(await importOriginal<object>()),
  api: vi.fn<() => Promise<never>>(() => Promise.reject(new Error('offline'))),
  beacon: vi.fn<() => void>()
}))
vi.mock('../lib/platform-now.ts', () => ({ platformNow: () => 'android' }))
vi.mock('../lib/scale.ts', async importOriginal => {
  const step = (name: string) => async () => {
    m.asked.push(name)
    return m.state
  }
  const p = {
    state: async () => m.state,
    allow: async () => {
      m.state = { ...m.state, permission: m.answer }
      return step('allow')()
    },
    enableBluetooth: step('bluetooth'),
    listen: step('listen'),
    stop: step('stop'),
    clear: step('clear'),
    tapeStart: async ({ round }: { round: number }) => {
      m.round = round
      m.asked.push('tape')
    },
    tapeStop: async () => {
      m.asked.push('tape off')
    },
    tapeDetails: async () => ({ text: 'raw', phone: 'Phone' }),
    addListener: async (e: keyof ScaleEvents, f: never) => {
      m.on[e] = f
    }
  }
  return {
    ...(await importOriginal<object>()),
    scalePlugin: async () => ({ p }),
    readScaleFile: async () => m.scale ?? { on: false, scale: null, display: 'kg' },
    saveScaleFile: async () => true
  }
})
vi.mock('../lib/scale-person.ts', () => ({ useScalePerson: () => ({ person: null, missing: [] }) }))
vi.mock('../lib/clipboard.ts', () => ({
  copyText: async (x: string) => {
    m.copied = x
    return true
  }
}))

import { todayISO } from '@forklift/core/format'
import { measurementValue } from '@forklift/core/measurements'
import type { State } from '@forklift/core/model'
import ScaleCard from '../components/ScaleCard.tsx'
import { _resetScale } from '../store/useScale.ts'
import { DEF, useStore } from '../store/useStore.ts'
import { _resetTape, useTape } from '../store/useTape.ts'
import { useUI } from '../store/useUI.ts'
import MeasureRound from './MeasureRound.tsx'

let roots: Root[] = []
async function render(el: ReactElement): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => root.render(<MemoryRouter>{el}</MemoryRouter>))
  return host
}
const leave = () =>
  act(async () => {
    for (const r of roots) r.unmount()
    roots = []
  })
const button = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const click = async (host: HTMLElement, text: string) => {
  const b = button(host, text)
  if (!b) throw new Error(`no button “${text}” in: ${host.textContent}`)
  await act(async () => b.click())
}
const title = (host: HTMLElement) => host.querySelector('h1')?.textContent
const fill = (host: HTMLElement, v: string) => {
  const input = host.querySelector('input')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, v)
    input?.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const today = (key: string) =>
  measurementValue(
    useStore.getState().S.measurements?.find(e => e.d === todayISO()),
    key
  )
const tries = (key: string) => useStore.getState().S.measureRounds?.[todayISO()]?.spots[key]?.tries

/* ---- the tape ---- */
const says = (e: object) => act(async () => m.on.tape?.({ round: m.round, ...e } as never))
const shows = (cm: number, around = true) => says({ is: 'live', cm, around })
const connected = () => says({ is: 'state', where: 'connected', trouble: '' })
const press = async (cm: number, over: object = {}) => {
  await shows(cm)
  await says({ is: 'press', cm, around: true, sure: true, ...over })
}
/** Taken off, put on again and pressed. */
const measure = async (cm: number) => {
  await shows(0)
  await press(cm)
}
async function round(): Promise<HTMLElement> {
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  await click(host, 'Use a Bluetooth tape')
  await connected()
  return host
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('scrollTo', vi.fn())
  localStorage.clear()
  _resetScale()
  _resetTape()
  Object.assign(m, { asked: [], on: {}, answer: 'granted', copied: '', scale: null })
  m.state = { supported: true, permission: 'granted', bluetooth: true, where: 'off' }
  useUI.setState({ sheets: [], toastMsg: '' })
  useStore.setState({
    S: Object.assign(structuredClone(DEF) as State, { unit: 'kg', measurements: [] }),
    user: null,
    ready: true
  })
})
afterEach(async () => {
  await leave()
  document.body.innerHTML = ''
})

it('the button takes the tries and the round goes on by itself, by the same rules as typing', async () => {
  const host = await round()
  await shows(38.2)
  expect(host.querySelector('.mround-tape .mround-value')?.textContent).toBe('38.2 cm')
  expect(host.textContent).toContain('Press the tape’s button')
  expect(today('neck')).toBeNull()
  await press(38.2)
  expect([title(host), today('neck')]).toEqual(['Neck', 38.2])
  expect(host.textContent).toContain('Take the tape off')
  expect(host.textContent).not.toContain('Press the tape’s button')
  await measure(38.6)
  expect([title(host), today('neck')]).toEqual(['Chest', 38.4])
  await measure(100)
  await measure(103)
  expect(host.textContent).toContain('These two are 3 cm apart')
  await measure(100.4)
  expect([title(host), today('chest'), tries('chest')]).toEqual(['Waist', 100.4, [100, 103, 100.4]])
  // typing goes on beside it
  fill(host, '84')
  act(() => host.querySelector('form')?.requestSubmit())
  await measure(84.4)
  expect([title(host), today('waist')]).toEqual(['Hips', 84.2])
})

it('takes nothing twice, and nothing for the spot that came after', async () => {
  const host = await round()
  await press(38.2)
  await press(38.2)
  await press(39)
  expect([title(host), tries('neck')]).toEqual(['Neck', [38.2]])
  expect(host.textContent).toContain('still where the last value came from')
  await measure(38.4)
  expect(title(host)).toBe('Chest')
  await press(38.4) // pressed once more, and the screen is on the next spot already
  expect([title(host), today('chest'), today('neck')]).toEqual(['Chest', null, 38.3])
  // after all: it can be told to, by a tap
  await click(host, 'Take 38.4 cm')
  expect(today('chest')).toBe(38.4)
})

it('typed off the tape, its button does not give the same again', async () => {
  const host = await round()
  await shows(38.2)
  fill(host, '38.2')
  await press(38.2)
  expect(host.textContent).toContain('there is a number in the field')
  act(() => host.querySelector('form')?.requestSubmit())
  await press(38.2)
  expect(tries('neck')).toEqual([38.2])
})

it('a value taken by mistake goes back with one tap, also the last one of the round', async () => {
  const host = await round()
  await press(38.2)
  await measure(38.9)
  expect([title(host), today('neck')]).toEqual(['Chest', 38.6])
  await click(host, 'Undo')
  expect([title(host), tries('neck')]).toEqual(['Neck', [38.2]])
  await press(38.4) // hardly moved, but the one before is gone
  expect([title(host), today('neck')]).toEqual(['Chest', 38.3])
  await measure(100)
  expect(button(host, 'Undo')).toBeUndefined() // that is the try's own now
  await leave()

  useStore.setState(s => ({ S: { ...s.S, measurements: [], measureRounds: {} } }))
  const next = await render(<MeasureRound />)
  await click(next, 'Only the waist')
  await click(next, 'Start')
  await click(next, 'Use a Bluetooth tape')
  await connected()
  await press(84)
  await measure(84.6)
  expect([title(next), useTape.getState().on]).toEqual(['Measured', false])
  await click(next, 'Undo')
  expect([title(next), tries('waist'), useTape.getState().on]).toEqual(['Waist', [84], true])
})

it('undone after “Measure again”, the value of before is still there', async () => {
  const host = await round()
  await press(38)
  await measure(38.2)
  await click(host, 'Back')
  await click(host, 'Measure again')
  await measure(45)
  await measure(45.2)
  expect([title(host), today('neck')]).toEqual(['Chest', 45.1])
  await click(host, 'Undo')
  expect([title(host), tries('neck')]).toEqual(['Neck', [45]])
  await act(async () => host.querySelector<HTMLElement>('.mround-tries button')?.click())
  expect([title(host), today('neck'), tries('neck')]).toEqual(['Neck', 38.1, [38, 38.2]])
  await measure(38.4) // and the next try is the first of a new one
  expect([title(host), tries('neck')]).toEqual(['Neck', [38.4]])
})

it('“Measure once more” does not count the same place twice', async () => {
  const host = await round()
  await press(38.2)
  await click(host, 'Once is enough')
  await click(host, 'Back')
  await press(38.2)
  await click(host, 'Measure once more')
  await press(38.2)
  expect([title(host), tries('neck')]).toEqual(['Neck', [38.2]])
  await measure(38.4)
  expect([title(host), tries('neck')]).toEqual(['Chest', [38.2, 38.4]])
})

it('set to zero while pulled out, it gives no value until that is put right', async () => {
  const host = await round()
  let now = Date.now()
  const time = vi.spyOn(Date, 'now').mockImplementation(() => now)
  await shows(40)
  now += 3000
  await shows(0) // the button is held, 40 cm of tape hanging out
  now += 100
  await says({ is: 'press', cm: 0, around: true, sure: true })
  expect(host.textContent).toContain('while it was pulled out')
  await press(44.2)
  await press(47)
  // the button once more, with the tape still out: it is as wrong as before
  await shows(0)
  await says({ is: 'press', cm: 0, around: true, sure: true })
  now += 3000
  await says({ is: 'press', cm: 0, around: true, sure: true })
  await press(84)
  expect(host.textContent).toContain('while it was pulled out')
  expect([title(host), tries('neck')]).toEqual(['Neck', undefined])
  // looked for anew, it is still wrong
  await click(host, 'Without the tape')
  await click(host, 'Use a Bluetooth tape')
  await connected()
  await press(44.2)
  expect(tries('neck')).toBeUndefined()
  // let in, then held
  await shows(0)
  now += 3000
  await says({ is: 'press', cm: 0, around: true, sure: true })
  expect(host.textContent).not.toContain('while it was pulled out')
  expect(host.textContent).toContain('set to zero')
  await press(38)
  expect(tries('neck')).toEqual([38])
  // or it was right all the time, and somebody says so
  await shows(0)
  await says({ is: 'press', cm: 0, around: true, sure: true })
  await press(38.4)
  expect(tries('neck')).toEqual([38])
  await click(host, 'It was all the way in')
  await press(38.4)
  expect(tries('neck')).toEqual([38, 38.4])
  time.mockRestore()
})

it('says what is wrong instead of taking it: zero, straight, the first thing heard, and a spot that is done', async () => {
  const host = await round()
  await says({ is: 'press', cm: 38, around: true, sure: false })
  expect(host.textContent).toContain('Press its button again to take 38 cm')
  await shows(0)
  await says({ is: 'press', cm: 0, around: true, sure: true })
  expect(host.textContent).toContain('set to zero')
  await shows(38, false)
  expect(host.textContent).toContain('measures straight')
  expect(host.querySelector('.mround-tape .mround-value')).toBeNull()
  await says({ is: 'press', cm: 38, around: false, sure: true })
  expect(useStore.getState().S.measurements).toEqual([])
  await measure(38)
  await measure(38.2)
  await click(host, 'Back')
  await measure(50)
  expect([title(host), today('neck')]).toEqual(['Neck', 38.1])
  expect(host.textContent).toContain('this spot has its value')
})

it('nothing is taken under a sheet', async () => {
  const host = await round()
  await click(host, 'Remember the exact place')
  await press(38.2)
  expect(today('neck')).toBeNull()
})

it('asleep it says so and loses nothing, and after a while the same length counts again', async () => {
  const host = await round()
  await press(38.2)
  await says({ is: 'state', where: 'looking', trouble: '' })
  expect(host.textContent).toContain('The tape is asleep')
  await connected()
  await press(38.2) // connected again at once: it was never off
  expect(tries('neck')).toEqual([38.2])
  await says({ is: 'state', where: 'looking', trouble: '' })
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6000)
  await connected()
  await press(38.2)
  now.mockRestore()
  expect([title(host), tries('neck')]).toEqual(['Chest', [38.2, 38.2]])
})

it('without permission, Bluetooth or a tape there is still the field', async () => {
  m.state = { ...m.state, permission: 'ask' }
  m.answer = 'blocked'
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  expect(m.asked).toEqual([])
  await click(host, 'Use a Bluetooth tape')
  expect(m.asked).toEqual(['allow', 'tape'])
  await says({ is: 'state', where: 'blocked', trouble: '' })
  expect(button(host, 'Open settings')).toBeTruthy()
  await says({ is: 'state', where: 'bluetooth', trouble: '' })
  expect(button(host, 'Turn on')).toBeTruthy()
  await says({ is: 'state', where: 'looking', trouble: 'other' })
  expect(host.textContent).toContain('named like the tape')
  await says({ is: 'over' })
  expect(button(host, 'Look again')).toBeTruthy()
  fill(host, '38')
  act(() => host.querySelector('form')?.requestSubmit())
  expect(today('neck')).toBe(38)
  await click(host, 'Copy the tape’s details')
  expect(m.copied).toContain('raw')
})

it('a phone that can’t is not offered it', async () => {
  m.state = { ...m.state, supported: false }
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  expect(button(host, 'Use a Bluetooth tape')).toBeUndefined()
})

it('the scale waits only while the tape is on, however that ends', async () => {
  m.scale = { on: true, scale: { address: '00:11:22:33:44:55', name: 'QN-Scale', kind: 'qn' }, display: 'kg' }
  await render(<ScaleCard />)
  expect(m.asked.at(-1)).toBe('listen')
  m.asked = []
  const host = await render(<MeasureRound />)
  await click(host, 'Start')
  expect(m.asked).toEqual([]) // a round that is typed leaves the scale alone
  const tapeOn = async (name = 'Use a Bluetooth tape') => {
    await click(host, name)
    expect([...m.asked].sort()).toEqual(['stop', 'tape'])
    m.asked = []
  }
  await tapeOn()
  await click(host, 'Without the tape')
  expect([...m.asked].sort()).toEqual(['listen', 'tape off'])
  m.asked = []
  await tapeOn()
  await says({ is: 'over' })
  expect(m.asked).toEqual(['listen'])
  m.asked = []
  await tapeOn('Look again')
  // left by back: the screen is gone, whatever the round was doing
  const last = roots.pop()
  await act(async () => last?.unmount())
  expect([...m.asked].sort()).toEqual(['listen', 'tape off'])
  // and what was still on its way is for nobody
  await press(38)
  expect(today('neck')).toBeNull()
})
