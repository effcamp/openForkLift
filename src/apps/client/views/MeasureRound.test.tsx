// @vitest-environment happy-dom
/* The guided round (#552) used the way a person uses it: type, measure twice, skip, go back, leave and go on, and the
   reminder that is only switched on with its button. The rules themselves are tested in packages/core. */
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async importOriginal => ({
  ...(await importOriginal<object>()),
  api: vi.fn<() => Promise<never>>(() => Promise.reject(new Error('offline'))),
  beacon: vi.fn<() => void>()
}))

import { todayISO } from '@forklift/core/format'
import { measurementValue } from '@forklift/core/measurements'
import type { State } from '@forklift/core/model'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import Measurements from './Measurements.tsx'
import MeasureRound from './MeasureRound.tsx'

let roots: Root[] = []
function render(el: ReactElement): HTMLElement {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  act(() => root.render(<MemoryRouter>{el}</MemoryRouter>))
  return host
}
const leave = () => {
  act(() => {
    for (const r of roots) r.unmount()
  })
  roots = []
  document.body.innerHTML = ''
}
const button = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const click = (host: HTMLElement, text: string) => {
  const b = button(host, text)
  if (!b) throw new Error(`no button “${text}” in: ${host.textContent}`)
  act(() => b.click())
}
const title = (host: HTMLElement) => host.querySelector('h1')?.textContent
const type = (host: HTMLElement, v: string) => {
  const input = host.querySelector('input')
  if (!input) throw new Error('no field')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, v)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  act(() => host.querySelector('form')?.requestSubmit())
}
const today = (key: string) =>
  measurementValue(
    useStore.getState().S.measurements?.find(e => e.d === todayISO()),
    key
  )
const seed = (extra: Partial<State> = {}) =>
  useStore.setState({
    S: Object.assign(structuredClone(DEF) as State, { unit: 'kg', measurements: [] }, extra),
    user: null
  })

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('scrollTo', vi.fn())
  localStorage.clear()
  useUI.setState({ sheets: [], toastMsg: '' })
  seed()
})
afterEach(leave)

it('the first round shows no last value, takes two tries, and a third when they are apart', () => {
  const host = render(<MeasureRound />)
  expect(host.querySelectorAll('[role=switch][aria-checked=true]')).toHaveLength(9)
  click(host, 'Start')
  expect([title(host), host.textContent?.includes('1 of 14')]).toEqual(['Neck', true])
  expect(host.textContent).not.toContain('Last time')
  type(host, '38.2')
  expect(title(host)).toBe('Neck')
  expect(today('neck')).toBe(38.2) // saved already, whatever comes next
  type(host, '38.6')
  expect([title(host), today('neck')]).toEqual(['Chest', 38.4])
  expect(host.querySelector('output')?.textContent).toBe('Neck: 38.4 cm')
  type(host, '100')
  type(host, '103')
  expect(host.textContent).toContain('These two are 3 cm apart')
  type(host, '100.4')
  expect([title(host), today('chest')]).toEqual(['Waist', 100.4])
})

it('brings the field back above the keyboard for the second try', () => {
  const host = render(<MeasureRound />)
  click(host, 'Start')
  host.querySelector('input')?.focus()
  vi.mocked(window.scrollTo).mockClear()
  const below = { top: innerHeight, bottom: innerHeight + 100 } as DOMRect
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(below)
  type(host, '38')
  rect.mockRestore()
  expect(window.scrollTo).toHaveBeenCalledWith(0, 116)
})

it('once is enough, a spot can be skipped, and a slip of the finger is not taken', () => {
  const host = render(<MeasureRound />)
  click(host, 'Start')
  type(host, '3.8')
  expect(useUI.getState().toastMsg).toContain('looks off')
  type(host, '')
  expect(useUI.getState().toastMsg).toContain('Type what the tape says')
  expect(useStore.getState().S.measurements).toEqual([])
  type(host, '38')
  click(host, 'Once is enough')
  expect([title(host), today('neck')]).toEqual(['Chest', 38])
  click(host, 'Skip')
  expect(title(host)).toBe('Waist')
  click(host, 'Back')
  click(host, 'Back')
  expect([title(host), host.querySelector('input')]).toEqual(['Neck', null])
  click(host, 'Next')
  // the chest was skipped, so it is not asked for again
  expect(title(host)).toBe('Waist')
})

it('left and opened again it goes on where it was, and the measurements screen says how far it is', () => {
  let host = render(<MeasureRound />)
  click(host, 'Start')
  type(host, '38')
  type(host, '38')
  leave()
  host = render(<Measurements />)
  expect(host.textContent).toContain('1 of 14 spots measured today')
  expect(button(host, 'Go on')).toBeTruthy()
  leave()
  host = render(<MeasureRound />)
  expect(title(host)).toBe('Chest')
})

it('shows the last value, and what it came to at the end; nothing is reminded of without the button', () => {
  seed({
    measurementEnabled: ['waist'],
    measurements: [{ id: 'a', d: '2026-01-05', t: 1, waist: 86, other: [] }]
  })
  const host = render(<MeasureRound />)
  click(host, 'Start')
  expect(host.textContent).toContain('Last time 86 cm')
  type(host, '84')
  type(host, '84.6')
  expect(title(host)).toBe('Measured')
  expect(host.textContent).toContain('84.3 cm')
  expect(useStore.getState().S.checkinReminder).toBeUndefined()
  click(host, 'Remind me')
  expect(useStore.getState().S.checkinReminder).toMatchObject({
    on: true,
    items: { waist: { every: 14, since: todayISO() } }
  })
  expect(host.textContent).toContain('The reminders are set')
})

it('a wrong try can be taken back, and a spot measured again', () => {
  const host = render(<MeasureRound />)
  click(host, 'Start')
  type(host, '83')
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="83 cm: Take back"]')?.click())
  expect(today('neck')).toBeNull()
  type(host, '38')
  type(host, '38')
  click(host, 'Back')
  click(host, 'Measure again')
  expect(document.activeElement).toBe(host.querySelector('input'))
  type(host, '39')
  type(host, '39')
  expect(today('neck')).toBe(39)
})

it('measuring again keeps the value until there is a new one', () => {
  const host = render(<MeasureRound />)
  click(host, 'Start')
  type(host, '38')
  type(host, '38.4')
  click(host, 'Back')
  click(host, 'Measure again')
  expect(today('neck')).toBe(38.2) // whoever leaves now has lost nothing
  type(host, '39')
  expect(today('neck')).toBe(39)
  act(() => host.querySelector<HTMLButtonElement>('button[aria-label="39 cm: Take back"]')?.click())
  expect(today('neck')).toBe(38.2)
  click(host, 'Keep 38.2 cm')
  expect([title(host), today('neck')]).toEqual(['Chest', 38.2])
})

it('left after the first try, the second can still be made', () => {
  let host = render(<MeasureRound />)
  click(host, 'Start')
  type(host, '38')
  leave()
  host = render(<MeasureRound />)
  expect(title(host)).toBe('Chest')
  click(host, 'Back')
  click(host, 'Measure once more')
  type(host, '38.4')
  expect([title(host), today('neck')]).toEqual(['Chest', 38.2])
})

it('one that is started, or looked at again, the next morning is a round of that day', () => {
  vi.useFakeTimers({ now: new Date('2026-12-23T22:00:00') })
  try {
    const host = render(<MeasureRound />)
    act(() => vi.setSystemTime(new Date('2026-12-24T07:00:00')))
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    click(host, 'Start')
    type(host, '38')
    const days = () => useStore.getState().S.measurements?.map(e => e.d)
    expect(days()).toEqual(['2026-12-24'])
    // past midnight it is still the same round
    act(() => vi.setSystemTime(new Date('2026-12-24T23:50:00')))
    type(host, '38')
    act(() => vi.setSystemTime(new Date('2026-12-25T00:10:00')))
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(title(host)).toBe('Chest')
    type(host, '100')
    expect(days()).toEqual(['2026-12-24'])
    act(() => vi.setSystemTime(new Date('2026-12-25T07:00:00')))
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    expect(title(host)).toBe('Measure step by step')
  } finally {
    leave()
    vi.useRealTimers()
  }
})

it('the reminder card says what it will switch on, and only that', () => {
  seed({
    measurementEnabled: ['neck', 'hips'],
    checkinReminder: { on: false, items: { photos: { every: 28 }, neck: { every: 7 } } }
  })
  const host = render(<MeasureRound />)
  click(host, 'Start')
  for (const v of ['38', '38', '95', '95']) type(host, v)
  const card = host.querySelector('.mround-plan')?.textContent
  expect(card).toContain('Every week: Neck.')
  expect(card).toContain('Every 4 weeks: Hips.')
  expect(card).toContain('on again with them: Progress photo.')
  expect(card).not.toContain('Waist')
})

it('in inches it shows and takes inches, and keeps centimetres', () => {
  seed({ measureUnit: 'in', measurementEnabled: ['waist'] })
  const host = render(<MeasureRound />)
  click(host, 'Start')
  type(host, '33')
  type(host, '33.6') // 1.5 cm
  expect(host.textContent).toContain('0.6 in apart')
  click(host, 'Keep the average, 33.3 in')
  expect(today('waist')).toBe(84.6)
})

it('the flexed arms are in the long form too, and saved there', () => {
  const key = 'other:upperArmFlexedLeft'
  const host = render(<Measurements />)
  click(host, 'Log')
  const sheet = useUI.getState().sheets.at(-1)
  if (!sheet) throw new Error('no sheet')
  const form = render(<>{sheet.render(() => {})}</>)
  const field = [...form.querySelectorAll('.measure-field')].find(f =>
    f.textContent.startsWith('Left upper arm, flexed')
  )
  const input = field?.querySelector('input')
  if (!input) throw new Error('no field for the flexed arm')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '37.5')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  click(form, 'Save')
  expect(today(key)).toBe(37.5)
  expect(host.textContent).toContain('Left upper arm, flexed 37.5 cm')
})
