// @vitest-environment happy-dom
/* What the screen says about a spot that was measured before (#552): a difference the tape alone can make is no change, on any
 * range and in any unit; where nobody knows the error it only names the value before. */
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async original => ({
  ...(await original<object>()),
  api: vi.fn<() => Promise<never>>(() => Promise.reject(new Error('offline'))),
  beacon: vi.fn<() => void>()
}))

import type { State } from '@forklift/core/model'
import { addDays } from '@forklift/core/time'
import { todayISO } from '@forklift/core/format'
import { DEF, useStore } from '../store/useStore.ts'
import Measurements from './Measurements.tsx'

const mounted: Root[] = []
const render = (el: ReactNode) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(<MemoryRouter>{el}</MemoryRouter>))
  return host
}
/** Values by how many days ago they were measured. */
const seed = (days: [number, Record<string, number>][], more: Partial<State> = {}) => {
  const measurements = days.map(([ago, values]) => {
    const d = addDays(todayISO(), -ago)
    return { id: d, d, t: 1, other: [], ...values }
  })
  useStore.setState({ S: { ...structuredClone(DEF), measurementEnabled: ['waist'], measurements, ...more } })
}
const card = (host: HTMLElement) => host.querySelector('.big')?.parentElement?.textContent ?? ''
const range = (host: HTMLElement, name: string) =>
  act(() => [...host.querySelectorAll<HTMLElement>('.seg-range button')].find(b => b.textContent === name)?.click())

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  document.body.replaceChildren()
})
afterEach(() => act(() => mounted.splice(0).forEach(r => r.unmount())))

it('a difference inside the error is no change, and has no number', () => {
  seed([
    [60, { waist: 90 }],
    [0, { waist: 87.5 }]
  ])
  const text = card(render(<Measurements />))
  expect(text).toMatch(/Since .+ no change beyond the measuring error of about 5\.8 cm/)
  expect(text).not.toContain('2.5')
})

it('one beyond it is named, since the first day of the range on show', () => {
  seed([
    [200, { waist: 97 }],
    [60, { waist: 90 }],
    [0, { waist: 88 }]
  ])
  const host = render(<Measurements />)
  expect(card(host)).toContain('no change beyond')
  range(host, '1Y')
  expect(card(host)).toMatch(/−9 cm since .+, more than the measuring error of about 5\.8 cm/)
  // Alone in its range: the one before it.
  range(host, '1M')
  expect(card(host)).toContain('no change beyond')
})

it('says the same in inches', () => {
  seed(
    [
      [60, { waist: 97 }],
      [0, { waist: 88 }]
    ],
    { measureUnit: 'in' }
  )
  expect(card(render(<Measurements />))).toMatch(/−3\.6 in since .+, more than the measuring error of about 2\.3 in/)
})

it('never says that something is more than itself, where inches round both to the same', () => {
  seed(
    [
      [60, { waist: 90 }],
      [0, { waist: 84.1 }]
    ],
    { measureUnit: 'in' }
  )
  expect(card(render(<Measurements />))).toMatch(/−2\.3 in since .+, more than the measuring error of about 2\.2 in/)
})

it('takes several entries of one day for one day', () => {
  seed([
    [60, { waist: 97 }],
    [0, { waist: 90 }],
    [0, { waist: 88 }]
  ])
  const host = render(<Measurements />)
  const value = host.querySelector('.big')?.textContent
  expect(card(host)).toContain(value === '88 cm' ? '−9 cm since' : '−7 cm since')
  range(host, '1M')
  expect(card(host)).toContain('more than the measuring error')
})

it('says the year of old values', () => {
  seed([
    [800, { waist: 97 }],
    [740, { waist: 88 }]
  ])
  const year = (ago: number) => addDays(todayISO(), -ago).slice(0, 4)
  const text = card(render(<Measurements />))
  expect(text).toMatch(new RegExp(`^Waist · [^:]*${year(740)}`))
  expect(text).toMatch(new RegExp(`since [^,]*,?[^,]*${year(800)}`))
})

it('says nothing about a first value, and draws how far it can be off', () => {
  seed([[0, { waist: 88 }]])
  const host = render(<Measurements />)
  expect(card(host)).toMatch(/^Waist · .+88 cm$/)
  expect(host.querySelector('.chart .cband')).toBeTruthy()
  expect(host.textContent).toContain('a general figure for this spot')
})

it('names only the value before where nobody knows the error', () => {
  seed(
    [
      [30, { bodyFat: 20 }],
      [0, { bodyFat: 18 }]
    ],
    { measurementEnabled: ['bodyFat'] }
  )
  const host = render(<Measurements />)
  expect(card(host)).toMatch(/Before: 20 %, on /)
  expect(host.textContent).not.toMatch(/since|Shaded/i)
  expect(host.querySelector('.chart .cband')).toBeNull()
})

it('leads to what the scale says, when there is a scale', () => {
  const row = (host: HTMLElement) =>
    [...host.querySelectorAll('button')].find(b => b.textContent?.startsWith('From your scale'))
  seed([[0, { waist: 88 }]])
  expect(row(render(<Measurements />))).toBeUndefined()
  const d = todayISO()
  const reading = { id: 's1', d, at: '07:00', w: 80, t: 1, src: 'scale', body: { fat: 21.34, muscle: 43.1 } }
  seed([[0, { waist: 88 }]], { bodyweight: [{ d, w: 80, t: 1, ins: [reading] }] })
  expect(row(render(<Measurements />))?.textContent).toBe('From your scaleBody fat 21.3 %, muscle 43.1 %')
})
