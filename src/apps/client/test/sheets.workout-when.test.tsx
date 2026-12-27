// @vitest-environment happy-dom
// A saved workout says when it began and ended (#629), on a line of its own above the weight and the energy.
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { instantAt } from '@forklift/core/time'
import type { Workout } from '@forklift/core/model'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { workoutDetailSheet } from '../sheets.tsx'

let root: Root | undefined
beforeEach(() => useUI.setState({ sheets: [] }))
afterEach(() => act(() => root?.unmount()))

const D = '2026-01-02'
const at = (from: string, to: string, over: Partial<Workout> = {}): Workout => ({
  id: 'w1',
  d: D,
  start: instantAt(D, from),
  end: instantAt(D, to),
  name: 'Push',
  entries: [{ id: '0025', sets: [{ w: 100, r: 10, done: true }] }],
  prs: [],
  ...over
})
/** The two lines under the name. */
function lines(w: Workout): (string | null)[] {
  useStore.setState(s => ({ S: { ...s.S, unit: 'kg', workouts: [w], routines: [], active: null } }))
  workoutDetailSheet(w)
  const host = document.createElement('div')
  const sheet = useUI.getState().sheets.at(-1) as unknown as { render: (close: () => void) => ReactNode }
  act(() => {
    root = createRoot(host)
    root.render(sheet.render(() => {}))
  })
  // The spaces in a time, and around "to", don't break the line.
  return [...host.querySelectorAll('.wd-top + div > div')].map(l => l.textContent?.replaceAll('\u00a0', ' ') ?? null)
}

it('says the day, from when to when and how long, and below it the weight and the energy', () => {
  const [when, what] = lines(at('17:05', '17:50'))
  expect(when).toBe('Fri 2 Jan · 5:05 PM to 5:50 PM · 45 min')
  expect(what).toMatch(/^1,000 kg · ≈ \d+ kcal/)
})

it('goes by the clock where it was paused, and the length leaves the pause out', () => {
  expect(lines(at('17:20', '17:50', { pausedMs: 15 * 60_000 }))[0]).toBe('Fri 2 Jan · 5:05 PM to 5:50 PM · 30 min')
})

it('has no times without a length, or where an import knew only the day', () => {
  expect(lines(at('17:05', '17:05'))[0]).toBe('Fri 2 Jan')
  expect(lines(at('18:00', '18:45', { id: 'iw1' }))[0]).toBe('Fri 2 Jan · 45 min')
})
