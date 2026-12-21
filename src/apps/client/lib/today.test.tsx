// @vitest-environment happy-dom
// A page left open moves to the new day at midnight, by the clock on the wall (lib/today.ts).
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { instantAt } from '@forklift/core/time'
import { useToday } from './today.ts'

let root: Root
let host: HTMLElement
let drawn: string[]
let hidden = false

function Today() {
  const day = useToday()
  drawn.push(day)
  return <p>{day}</p>
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  hidden = false
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
  drawn = []
  host = document.createElement('div')
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const openAt = (day: string, clock: string) => {
  vi.setSystemTime(instantAt(day, clock))
  act(() => root.render(<Today />))
}
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
const show = (on: boolean) => {
  hidden = !on
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
}

it('turns at midnight, not before, and draws once for it', () => {
  openAt('2026-12-31', '23:58')
  pass(119_000)
  expect(drawn).toEqual(['2026-12-31'])
  pass(1000)
  expect(host.textContent).toBe('2027-01-01')
  expect(drawn).toEqual(['2026-12-31', '2027-01-01'])
})

// 25 hours in Halifax, 24 h 30 min on Lord Howe (pnpm test:tz)
it.each(['2026-11-01', '2027-03-14', '2027-04-04', '2027-10-03'])(
  'turns once on the day the clocks change, %s',
  day => {
    openAt(day, '00:00')
    const next = instantAt(
      day.replace(/\d\d$/, d => String(Number(d) + 1).padStart(2, '0')),
      '00:00'
    )
    pass(next - Date.now() - 1000)
    expect(drawn).toEqual([day])
    pass(1000)
    expect(drawn).toHaveLength(2)
  }
)

it('hidden over midnight, it is on the new day as soon as it shows', () => {
  openAt('2026-12-18', '22:00')
  show(false)
  expect(vi.getTimerCount()).toBe(0)
  pass(10 * 3_600_000)
  expect(host.textContent).toBe('2026-12-18')
  show(true)
  expect(host.textContent).toBe('2026-12-19')
})

it('leaves no timer behind', () => {
  openAt('2026-12-18', '22:00')
  expect(vi.getTimerCount()).toBeGreaterThan(0)
  act(() => root.render(null))
  expect(vi.getTimerCount()).toBe(0)
})
