// @vitest-environment happy-dom
// Issue #632 companion: the Home weight card draws the same bodyweight entries and must place
// them by their own date too — the change stamp `t` (fresh for a whole imported history) is not
// the day they were weighed.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.ts'
import Home from './Home.tsx'

const mocks = vi.hoisted(() => ({ charts: [] }))
vi.mock('../components/FoodHome.tsx', () => ({ default: () => null, foodOnHome: () => false })) // asks the server
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('../sheets.tsx', () => ({
  bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))
vi.mock('../components/LineChart.tsx', () => ({ default: props => { mocks.charts.push(props); return null } }))

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); mocks.charts = [] })

const noonOf = d => new Date(d + 'T12:00:00').getTime()
const mountWith = (bodyweight, more = {}) => {
  useStore.setState(s => ({
    S: { ...s.S, routines: [], workouts: [], bodyweight, dayPlan: {}, week: {}, active: null, showWeightCard: true, measurements: [], bodyComp: {}, ...more },
    user: null,
  }))
  act(() => root.render(<Home />))
}

describe('Home body-weight card points', () => {
  it('places imported weigh-ins on their own days, not on the import moment', () => {
    const stamp = Date.now()   // what the store's stampChange leaves on a fresh import
    const imported = [
      { d: '2021-01-05', w: 90, t: stamp },
      { d: '2021-06-05', w: 89, t: stamp },
      { d: '2022-12-01', w: 76.3, t: stamp },
    ]
    mountWith(imported)
    const chart = mocks.charts.find(c => c.h === 130)   // the weight card's chart
    expect(chart.points.map(p => p.t)).toEqual(imported.map(b => noonOf(b.d)))
    expect(chart.points.map(p => p.y)).toEqual([90, 89, 76.3])
    expect(chart.points.map(p => p.d)).toEqual(imported.map(b => b.d))
  })

  it('adds body fat of the same days on a scale of its own, and nothing without any', () => {
    const bodyweight = [{ d: '2026-03-01', w: 80 }, { d: '2026-03-10', w: 79 }]
    mountWith(bodyweight)
    const alone = mocks.charts.filter(c => c.h === 130).at(-1)
    expect(alone.right).toBeNull()
    expect(alone.ariaLabel).toBe('Body weight')
    mountWith(bodyweight, {
      bodyComp: { a: { k: 'fat', t: noonOf('2026-03-01'), v: 20 }, b: { k: 'fat', t: noonOf('2026-02-01'), v: 22 } },
      measurements: [{ d: '2026-03-10', t: 1, bodyFat: 19, other: [] }]
    })
    const both = mocks.charts.filter(c => c.h === 130).at(-1)
    expect(both.points).toEqual(alone.points)
    expect(both.right.points.map(p => [p.d, p.y])).toEqual([['2026-03-01', 20], ['2026-03-10', 19]])
    expect(both.right.unit).toBe('%')
    expect(both.ariaLabel).toBe('Body weight and body fat')
  })
})
