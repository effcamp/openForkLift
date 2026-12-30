// @vitest-environment happy-dom
// The body weight card of Home and Stats (issue #596): one card, the same on both, down to the days chosen.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays, noonOf } from '@forklift/core/time'
import { todayISO } from '@forklift/core/format'
import { useStore } from '../store/useStore.ts'
import { useWeightRange } from '../store/useWeightRange.ts'
import Home from '../views/Home.tsx'
import Stats from '../views/Stats.tsx'
import { bwSheet, goalSheet, weighInsSheet } from '../sheets.tsx'

const mocks = vi.hoisted(() => ({ charts: [], pick: null, nav: vi.fn(), sheets: {} }))
vi.mock('./FoodHome.tsx', () => ({ default: () => null, foodOnHome: () => false })) // asks the server
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav }))
vi.mock('../sheets.tsx', () => ({
  bwSheet: vi.fn(), goalSheet: vi.fn(), weighInsSheet: vi.fn(), dayOverrideSheet: vi.fn(), calendarSheet: vi.fn(),
  workoutDetailSheet: vi.fn(), exerciseHistorySheet: vi.fn(), WorkoutRow: () => null, bwDeltaColor: () => 'inherit',
}))
// It says what it was given, so that comparing the two cards compares the charts too.
vi.mock('./LineChart.tsx', () => ({
  default: ({ onPick, ...props }) => {
    mocks.pick = onPick
    mocks.charts.push(props)
    return <i data-chart={JSON.stringify(props)} />
  }
}))

const ago = n => addDays(todayISO(), -n)
let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  mocks.charts = []
  vi.clearAllMocks()
  useWeightRange.setState({ range: 90 })
})

const put = more => useStore.setState(s => ({
  S: {
    ...s.S, unit: 'kg', routines: [], workouts: [], bodyweight: [], measurements: [], bodyComp: {}, targetW: null, rateGoal: null,
    dayPlan: {}, week: {}, active: null, ...more
  },
  user: null
}))
const card = () => [...host.querySelectorAll('.card')].find(c => c.querySelector('.card-head-title')?.textContent === 'Body weight')
const on = Page => {
  act(() => root.render(<Page key={Page.name} />))
  return card()
}
const press = label => act(() => [...card().querySelectorAll('button')].find(b => b.textContent === label).click())
const chart = () => JSON.parse(card().querySelector('[data-chart]').dataset.chart)
const scaleReading = (d, w, fat) => ({ d, w, t: noonOf(d), ins: [{ id: d, d, at: '12:00', w, t: noonOf(d), src: 'scale', seen: { t: noonOf(d), kg: w }, body: { fat } }] })

const CASES = {
  'nothing logged': {},
  'typed by hand': { bodyweight: [{ d: ago(8), w: 81 }, { d: ago(1), w: 80 }] },
  'a scale, body fat and a goal': {
    bodyweight: [scaleReading(ago(100), 84, 23), scaleReading(ago(8), 81, 21), scaleReading(ago(1), 80, 20)], targetW: 78,
    rateGoal: { dir: 'lose', by: '%', lo: 0.5, hi: 1 }
  },
  'body fat typed': { bodyweight: [{ d: ago(8), w: 81 }], measurements: [{ id: 'm', d: ago(8), t: 1, bodyFat: 19, other: [] }] },
  'pounds': { unit: 'lb', bodyweight: [{ d: ago(8), w: 180 }, { d: ago(1), w: 179 }], targetW: 170 }
}

describe('the body weight card on Home and Stats', () => {
  // The ids of a card's own parts are React's, counted from the start of the page.
  const drawn = el => el.outerHTML.replace(/\b(id|aria-\w+)="[^"]*_r_[^"]*"/g, '')
  it.each(Object.entries(CASES))('is the same on both: %s', (_what, more) => {
    put(more)
    const home = drawn(on(Home))
    expect(home.length).toBeGreaterThan(300)
    expect(drawn(on(Stats))).toBe(home)
  })

  it('keeps the days chosen on one for the other', () => {
    put(CASES['a scale, body fat and a goal'])
    on(Stats)
    expect(chart().points).toHaveLength(2)
    void press('All')
    expect(chart().points).toHaveLength(3)
    on(Home)
    expect(chart().points).toHaveLength(3)
    void press('1M')
    on(Stats)
    expect(chart().points).toHaveLength(2)
  })

  it('opens everything from the scale, and says from where', () => {
    put(CASES['a scale, body fat and a goal'])
    on(Home)
    act(() => card().querySelector('.bw-scale').click())
    on(Stats)
    act(() => card().querySelector('.bw-scale').click())
    expect(mocks.nav.mock.calls).toEqual([['/stats/scale?from=home'], ['/stats/scale']])
  })
})

describe('what is on it', () => {
  it('has the latest weight and body fat, which are the last points of its chart', () => {
    put(CASES['a scale, body fat and a goal'])
    on(Home)
    expect(card().querySelector('.big').textContent).toBe('80 kg')
    expect(card().querySelector('.bw-fat').textContent).toBe('Body fat 20 %')
    const { points, right, ariaLabel, goal } = chart()
    expect([points.at(-1).y, right.points.at(-1).y, right.unit, goal]).toEqual([80, 20, '%', 78])
    expect(ariaLabel).toBe('Body weight and body fat')
    expect(card().textContent).toContain('Goal 78 kg · 2 kg to lose')
    expect(card().querySelector('.bw-rate')).not.toBeNull()
  })

  it('draws the trend of the days shown, not of the first ones', () => {
    put({ bodyweight: [{ d: ago(200), w: 95 }, { d: ago(190), w: 94 }, { d: ago(8), w: 81 }, { d: ago(1), w: 80 }] })
    on(Home)
    const { points, trend } = chart()
    expect(trend.map(p => p.t)).toEqual(points.map(p => p.t))
  })

  it('opens the sheets of its buttons', () => {
    put(CASES['a scale, body fat and a goal'])
    on(Home)
    void press('Log')
    void press('78')
    act(() => card().querySelector('[data-tour="home-weighins"]').click())
    for (const sheet of [bwSheet, goalSheet, weighInsSheet]) expect(sheet).toHaveBeenCalledOnce()
  })

  it('says when the last weigh-in was if the chosen days have none, with its year', () => {
    put({ bodyweight: [scaleReading('2021-01-05', 81, 21), scaleReading('2021-02-05', 80, 20)] })
    on(Home)
    expect(card().querySelector('[data-chart]')).toBeNull()
    expect(card().querySelector('.bw-none').textContent).toMatch(/No weigh-in in this time\. .*2021/)
    expect(card().querySelector('.bw-now .bw-dated').textContent).toContain('2021')
    void press('All')
    expect(chart().points).toHaveLength(2)
  })

  it('shows body fat without any weigh-in, and no value that is not one', () => {
    put({ measurements: [{ id: 'm', d: ago(8), t: 1, bodyFat: 19, other: [] }] })
    on(Home)
    expect(card().querySelector('.bw-fat').textContent).toContain('Body fat 19 %')
    put({ bodyweight: [scaleReading(ago(8), 81, null), scaleReading(ago(1), 81.01, 0), { d: ago(0), w: null }] })
    on(Home)
    expect(card().querySelector('.big').textContent).toBe('81 kg')
    expect(card().querySelector('.bw-now svg')).toBeNull() // no arrow for a change that rounds away
    expect([card().querySelector('.bw-fat'), chart().right]).toEqual([null, null])
  })

  it('leaves out what needs body fat, a scale or a weigh-in', () => {
    put(CASES['typed by hand'])
    on(Stats)
    expect([card().querySelector('.bw-fat'), card().querySelector('.bw-scale'), chart().right]).toEqual([null, null, null])
    expect(chart().ariaLabel).toBe('Body weight')
    put({})
    on(Home)
    expect(card().querySelector('[data-chart]')).toBeNull()
    expect([...card().querySelectorAll('button')].map(b => b.textContent)).toEqual(['Log', 'Goal'])
  })

  it('lets typed body fat count on its day, and names the day when it is not the weight’s', () => {
    const { bodyweight } = CASES['a scale, body fat and a goal']
    const typed = d => ({ bodyweight, measurements: [{ id: 'm', d, t: 1, bodyFat: 18.4, other: [] }] })
    put(typed(ago(1)))
    on(Home)
    expect(card().querySelector('.bw-fat').textContent).toBe('Body fat 18.4 %')
    expect(chart().right.points.at(-1).y).toBe(18.4)
    put(typed(ago(0)))
    on(Home)
    expect(card().querySelector('.bw-fat .bw-dated')).not.toBeNull()
    expect(chart().right.points.at(-1).y).toBe(20) // the chart ends with the last weigh-in
  })

  it('places imported weigh-ins on their own days, not on the import moment', () => {
    const t = Date.now()
    const imported = [{ d: '2021-01-05', w: 90, t }, { d: '2022-12-01', w: 76.3, t }]
    put({ bodyweight: imported })
    on(Home)
    void press('All')
    expect(chart().points.map(p => [p.d, p.t, p.y])).toEqual(imported.map(b => [b.d, noonOf(b.d), b.w]))
  })
})

describe('a day picked on its chart', () => {
  const words = el => el.textContent.replace(/\s+/g, ' ').trim()
  const pick = day => {
    act(() => mocks.pick(day))
    return card().querySelector('.bw-picked')
  }

  it('is shown where the latest values are, and they come back after it', () => {
    put(CASES['a scale, body fat and a goal'])
    on(Home)
    const before = card().outerHTML
    const shown = pick({ d: ago(8), y: 81, trend: 80.96, right: 21.04 })
    expect(shown.querySelector('.big').textContent).toBe('81 kg')
    expect([...shown.querySelectorAll('.bw-dated > *')].map(words)).toEqual([expect.stringMatching(/\d/), 'Trend 81'])
    expect(words(shown.querySelector('.bw-fat'))).toBe('Body fat 21 %')
    expect(shown.textContent).toContain('Goal 78 kg')
    expect(shown.textContent).not.toContain('to lose') // that is said of today
    expect(shown.parentElement.className).toContain('is-picked')
    expect(pick(null)).toBeNull()
    expect(card().outerHTML).toBe(before)
  })

  it('has a dash for a value the day has not, never that of another day', () => {
    put(CASES['a scale, body fat and a goal'])
    on(Home)
    expect(words(pick({ d: ago(8), y: 81, trend: 81 }).querySelector('.bw-fat'))).toBe('Body fat –')
    const typed = pick({ d: ago(5), y: null, right: 20.5 })
    expect([words(typed.querySelector('.big')), words(typed.querySelector('.bw-fat'))]).toEqual(['– kg', 'Body fat 20.5 %'])
    expect(typed.textContent).not.toContain('Trend')
  })

  it('has the lines the latest values have, and no others', () => {
    put(CASES['typed by hand'])
    on(Home)
    const shown = pick({ d: ago(8), y: 81, trend: 81 })
    expect(shown.children).toHaveLength(1)
    expect(card().querySelector('.bw-latest').children).toHaveLength(1)
  })

  it('names the year of a day that is not of this one', () => {
    put(CASES['typed by hand'])
    on(Home)
    expect(pick({ d: '2021-02-05', y: 81 }).querySelector('.bw-dated').textContent).toBe('5 Feb 2021')
  })
})
