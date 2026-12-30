// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import LineChart from './LineChart.tsx'
import { fmtDate, isoOf } from '@forklift/core/format'
import { sourceFiles } from '../scripts/source-files.mjs'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let container
let root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const point = (year, month, day, y) => ({
  d: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  t: new Date(year, month - 1, day, 12).getTime(),
  y
})

const firstPoints = [
  { t: Date.UTC(2026, 0, 1), y: 80, d: '2026-01-01' },
  { t: Date.UTC(2026, 0, 15), y: 82, d: '2026-01-15' },
]
const nextPoints = [
  { t: Date.UTC(2026, 1, 1), y: 78, d: '2026-02-01' },
  { t: Date.UTC(2026, 1, 15), y: 79, d: '2026-02-15' },
]

function renderChart(points) {
  act(() => root.render(<LineChart points={points} axes={false} unit="kg" />))
}

function hoverAt(clientX) {
  act(() => {
    container.querySelector('.chart-i').dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX }))
  })
  return container.querySelector('.ctip').textContent
}

describe('LineChart holes', () => {
  it('draws nothing where nothing is known, neither line nor fill', () => {
    const days = [1, 2, 3, 20, 21, 22].map(d => point(2026, 1, d, 60 + d / 10))
    const trend = days.map(p => ({ ...p, hole: p.d === '2026-01-20' }))
    act(() => root.render(<LineChart points={days} trend={trend} axes={false} />))
    const sizes = tag => [...container.querySelectorAll(tag)].map(l => l.getAttribute('points').trim().split(' ').length)
    expect(sizes('polyline')).toEqual([3, 3])
    // Each with its two corners on the ground.
    expect(sizes('polygon')).toEqual([5, 5])
    act(() => root.render(<LineChart points={days} trend={days} axes={false} />))
    expect(sizes('polyline')).toEqual([6])
    // A fainter line has its holes too, and a point alone is a dot: twice the same.
    const two = days.map((p, i) => ({ ...p, part: i < 5 ? 0 : 1, hole: i === 3 || i === 4 }))
    act(() => root.render(<LineChart points={days} trend={two} axes={false} />))
    expect(sizes('polyline')).toEqual([3, 2, 2, 2])
  })
})

describe('LineChart hover date', () => {
  it('keeps same-year points in the compact format', () => {
    const first = point(2026, 1, 15, 70)
    renderChart([first, point(2026, 2, 15, 71)])

    expect(hoverAt(0)).toBe(`${fmtDate(first.d, true)} · 70 kg`)
  })

  it('includes the calendar year at a short cross-year boundary', () => {
    const first = point(2025, 11, 30, 70)
    const last = point(2026, 2, 1, 71)
    renderChart([first, last])

    expect(hoverAt(0)).toBe(`${fmtDate(first.d, true, true)} · 70 kg`)
    expect(hoverAt(340)).toBe(`${fmtDate(last.d, true, true)} · 71 kg`)
  })

  it('keeps a single point compact', () => {
    const only = point(2026, 7, 4, 70)
    renderChart([only])

    expect(hoverAt(170)).toBe(`${fmtDate(only.d, true)} · 70 kg`)
  })

  it('uses timestamp-only points when deciding whether to show the year', () => {
    const first = point(2025, 12, 31, 70)
    const last = point(2026, 1, 1, 71)
    const timestampOnly = [{ t: first.t, y: first.y }, { t: last.t, y: last.y }]
    renderChart(timestampOnly)

    const lastIso = isoOf(new Date(last.t))
    expect(hoverAt(340)).toBe(`${fmtDate(lastIso, true, true)} · 71 kg`)
  })
})

describe('LineChart hover state', () => {
  it('clears the tooltip and hover markers when points are replaced, then allows hovering again', () => {
    renderChart(firstPoints)
    hoverAt(170)

    expect(container.querySelector('.ctip')).toBeTruthy()
    expect(container.querySelector('.cvl')).toBeTruthy()
    expect(container.querySelector('.chl')).toBeTruthy()

    renderChart(nextPoints)

    expect(container.querySelector('.ctip')).toBeNull()
    expect(container.querySelector('.cvl')).toBeNull()
    expect(container.querySelector('.chl')).toBeNull()

    hoverAt(170)
    expect(container.querySelector('.ctip')).toBeTruthy()
    expect(container.querySelector('.cvl')).toBeTruthy()
  })
})

describe('LineChart y axis', () => {
  it('labels the zero line 0, never -0, when the range dips just below zero', () => {
    act(() => root.render(<LineChart points={[point(2026, 1, 1, 70), point(2026, 1, 8, 9999)]} axes unit="kg" />))
    const labels = [...container.querySelectorAll('text')].map(n => n.textContent)
    expect(labels).toContain('0')
    expect(labels.some(l => /^[-\u2212]0$/.test(l))).toBe(false)
  })
})

describe('LineChart x axis', () => {
  // The date labels under the plot, left to right (the y labels sit at the left edge, end-anchored).
  const xLabels = (points, h = 150) => {
    act(() => root.render(<LineChart points={points} h={h} axes unit="kg" />))
    return [...container.querySelectorAll('text')].filter(n => n.getAttribute('y') === String(h - 7)).map(n => n.textContent)
  }
  const at = (year, month, day, hour, y) => ({ t: new Date(year, month - 1, day, hour).getTime(), y })

  it('writes each date once over a span of two days', () => {
    expect(xLabels([at(2026, 10, 16, 10, 50), at(2026, 10, 17, 18, 60)])).toEqual(['16 Oct', '17 Oct'])
  })

  it('writes one date for a span inside one day', () => {
    expect(xLabels([at(2026, 10, 16, 9, 50), at(2026, 10, 16, 19, 60)])).toEqual(['16 Oct'])
  })

  it('keeps three dates when they differ', () => {
    expect(xLabels([at(2026, 10, 1, 12, 50), at(2026, 10, 15, 12, 60)])).toEqual(['1 Oct', '8 Oct', '15 Oct'])
  })

  it('gives the months their year over more than a year, and not within one', () => {
    const long = xLabels([at(2025, 3, 18, 12, 50), at(2026, 10, 17, 12, 60)])
    expect(long[0]).toBe("Apr '25")
    expect(long.at(-1)).toBe("Oct '26")
    expect(new Set(long).size).toBe(long.length)
    expect(xLabels([at(2025, 10, 20, 12, 50), at(2026, 9, 30, 12, 60)]).every(l => !l.includes("'"))).toBe(true)
  })

  it('gives the months their year at exactly 366 days, where Apr comes round again', () => {
    const edge = xLabels([at(2025, 3, 31, 0, 50), at(2026, 4, 1, 0, 60)])
    expect(edge[0]).toBe("Apr '25")
    expect(edge.at(-1)).toBe("Apr '26")
    expect(new Set(edge).size).toBe(edge.length)
  })
})

// A chart is the only place these numbers exist, and it is drawn as shapes: without a name and a
// spoken run of the line, a screen reader hears the axis ticks and nothing else. The values are
// otherwise reachable only by hovering, which needs a pointer. (CONTRIBUTING: "Accessibility passes
// on the workout and chart screens".) StackBar already does this with role="img" + aria-label.
describe('LineChart accessible name', () => {
  const label = () => {
    const svg = container.querySelector('svg')
    return { role: svg.getAttribute('role'), label: svg.getAttribute('aria-label') }
  }

  it('names the chart and says where the line runs', () => {
    act(() => root.render(<LineChart points={firstPoints} axes={false} unit="kg" ariaLabel="Body weight" />))
    const { role, label: aria } = label()
    expect(role).toBe('img')
    expect(aria.startsWith('Body weight: ')).toBe(true)
    // both endpoints, date and value, so the shape of the line comes across
    expect(aria).toContain(fmtDate('2026-01-01', true))
    expect(aria).toContain('80 kg')
    expect(aria).toContain(fmtDate('2026-01-15', true))
    expect(aria).toContain('82 kg')
  })

  it('says one value for one point, instead of a range from it to itself', () => {
    act(() => root.render(<LineChart points={[firstPoints[0]]} axes={false} unit="kg" ariaLabel="Body weight" />))
    const { label: aria } = label()
    expect(aria.match(/80 kg/g)).toHaveLength(1)
    expect(aria).not.toContain(' to ')
  })

  it('adds the goal it draws, and the year when the span crosses one', () => {
    act(() => root.render(<LineChart points={firstPoints} axes={false} unit="kg" goal={75} ariaLabel="Body weight" />))
    expect(label().label).toContain('75 kg')
    const across = [{ t: Date.UTC(2025, 10, 30), y: 80, d: '2025-11-30' }, { t: Date.UTC(2026, 0, 15), y: 82, d: '2026-01-15' }]
    act(() => root.render(<LineChart points={across} axes={false} unit="kg" ariaLabel="Body weight" />))
    expect(label().label).toContain(fmtDate('2025-11-30', true, true))
  })

  it('says the shared days once for several lines, then only each line’s own values', () => {
    const sys = [{ t: Date.UTC(2026, 0, 1), y: 120, d: '2026-01-01' }, { t: Date.UTC(2026, 0, 15), y: 118, d: '2026-01-15' }]
    const dia = [{ t: Date.UTC(2026, 0, 1), y: 80, d: '2026-01-01' }, { t: Date.UTC(2026, 0, 15), y: 79, d: '2026-01-15' }]
    act(() => root.render(<LineChart points={sys} axes={false} unit="mmHg" ariaLabel="Blood pressure"
      series={[{ points: sys, color: 'var(--red)', label: 'Systolic' }, { points: dia, color: 'var(--blue)', label: 'Diastolic' }]} />))
    const { label: aria } = label()
    expect(aria).toContain('Systolic')
    expect(aria).toContain('Diastolic')
    expect(aria.indexOf('Systolic')).toBeLessThan(aria.indexOf('Diastolic'))
    // the two days appear once, in the span, not twice per line
    expect(aria.match(/1 Jan/g)).toHaveLength(1)
    expect(aria.match(/15 Jan/g)).toHaveLength(1)
    expect(aria).toContain('Systolic 120 mmHg to 118 mmHg')
    expect(aria).toContain('Diastolic 80 mmHg to 79 mmHg')
  })

  it('says the day once when several lines share a single day, though not one instant', () => {
    // Two sessions on one day are two timestamps but one day: what the per-set chart really gets.
    const at = h => [{ t: Date.UTC(2026, 0, 15, 8 + h), y: 100, d: '2026-01-15' }, { t: Date.UTC(2026, 0, 15, 9 + h), y: 110, d: '2026-01-15' }]
    act(() => root.render(<LineChart points={at(0)} axes={false} unit="kg" ariaLabel="Per set"
      series={[{ points: at(0), color: 'var(--red)', label: 'Set 1' }, { points: at(4), color: 'var(--blue)', label: 'Set 2' }]} />))
    const { label: aria } = label()
    expect(aria.match(/15 Jan/g)).toHaveLength(1)
    expect(aria).toContain('(' + fmtDate('2026-01-15', true) + ')')
    expect(aria).toContain('Set 1 100 kg to 110 kg')
  })

  it('spans the widest line, not whichever series comes first', () => {
    const short = [{ t: Date.UTC(2026, 0, 5), y: 10, d: '2026-01-05' }, { t: Date.UTC(2026, 0, 10), y: 12, d: '2026-01-10' }]
    const long = [{ t: Date.UTC(2026, 0, 1), y: 5, d: '2026-01-01' }, { t: Date.UTC(2026, 0, 20), y: 7, d: '2026-01-20' }]
    act(() => root.render(<LineChart points={short} axes={false} unit="kg" ariaLabel="Per set"
      series={[{ points: short, color: 'var(--red)', label: 'Set 1' }, { points: long, color: 'var(--blue)', label: 'Set 2' }]} />))
    const { label: aria } = label()
    expect(aria).toContain('(' + fmtDate('2026-01-01', true) + ' to ' + fmtDate('2026-01-20', true) + ')')
  })

  // A blood-pressure entry may hold the top number without the bottom one: measurementSeries drops
  // the missing key, so the second series arrives empty. The chart draws nothing for it, and the
  // name must not reach for a value that is not there.
  it('leaves a series with no points out of the name instead of reaching for a value', () => {
    const sys = [{ t: Date.UTC(2026, 0, 1), y: 120, d: '2026-01-01' }, { t: Date.UTC(2026, 0, 15), y: 118, d: '2026-01-15' }]
    act(() => root.render(<LineChart points={sys} axes={false} unit="mmHg" ariaLabel="Blood pressure"
      series={[{ points: sys, color: 'var(--red)', label: 'Systolic' }, { points: [], color: 'var(--blue)', label: 'Diastolic' }]} />))
    const { role, label: aria } = label()
    expect(role).toBe('img')
    expect(aria).toContain('Systolic 120 mmHg to 118 mmHg')
    expect(aria).not.toContain('Diastolic')
  })

  it('names the chart alone when no series has a point', () => {
    const anchors = [{ t: Date.UTC(2026, 0, 1), y: 120, d: '2026-01-01' }]
    act(() => root.render(<LineChart points={anchors} axes={false} unit="mmHg" ariaLabel="Blood pressure"
      series={[{ points: [], color: 'var(--red)', label: 'Systolic' }, { points: [], color: 'var(--blue)', label: 'Diastolic' }]} />))
    expect(label().label).toBe('Blood pressure')
  })

  // The year is said when the span crosses one. The flag comes from the points the hover walks,
  // and a lone diastolic reading (the CSV import does not check the pair) sits in a series but not
  // in those points, so the span can reach a year the flag has never seen: two dates a year apart
  // then read as one day.
  it('says the year when only a series reaches into another one', () => {
    const sys = [{ t: Date.UTC(2026, 0, 5), y: 120, d: '2026-01-05' }, { t: Date.UTC(2026, 0, 20), y: 118, d: '2026-01-20' }]
    const dia = [{ t: Date.UTC(2025, 0, 5), y: 80, d: '2025-01-05' }]
    act(() => root.render(<LineChart points={sys} axes={false} unit="mmHg" ariaLabel="Blood pressure"
      series={[{ points: sys, color: 'var(--red)', label: 'Systolic' }, { points: dia, color: 'var(--blue)', label: 'Diastolic' }]} />))
    const { label: aria } = label()
    expect(aria).toContain('2025')
    expect(aria).toContain('2026')
    // one day, not two dates a year apart collapsed into it
    expect(aria).not.toContain('(5 Jan)')
  })

  it('stays an ordinary svg when nothing names it, rather than an image with no name', () => {
    act(() => root.render(<LineChart points={firstPoints} axes={false} unit="kg" />))
    expect(label().role).toBeNull()
    expect(label().label).toBeNull()
  })

  it('never leaves the drawn axis text to be read on its own next to the name', () => {
    act(() => root.render(<LineChart points={firstPoints} unit="kg" ariaLabel="Body weight" />))
    // role="img" with a name makes the subtree presentational; the ticks must not also be read.
    expect(container.querySelector('svg').getAttribute('aria-hidden')).not.toBe('true')
    expect(container.querySelector('.ctip')).toBeNull()   // the hover tooltip is not a second name
  })
})

// Body fat beside body weight on Home (#176): two measures that share their days but not a scale.
describe('LineChart right axis', () => {
  const weights = [point(2026, 1, 1, 80), point(2026, 1, 8, 81), point(2026, 1, 15, 82)]
  const fat = [point(2026, 1, 1, 20), point(2026, 1, 4, 19), point(2026, 1, 15, 18)]
  const show = (right, props = {}) => {
    void act(() => root.render(<LineChart points={weights} unit="kg" ariaLabel="Both" right={right} {...props} />))
  }
  const line = points => ({ points, color: 'var(--purple)', unit: '%', label: 'Body fat' })
  const rightTicks = () => [...container.querySelectorAll('.cax-r')].map(n => n.textContent)
  const leftTicks = () =>
    [...container.querySelectorAll('text[text-anchor="end"]')].filter(n => n.getAttribute('x') === '29').map(n => n.textContent)

  it('gives each line its own scale', () => {
    show(null)
    const alone = leftTicks()
    show(line(fat))
    expect(rightTicks()).toEqual(['18%', '19%', '20%'])
    expect(leftTicks()).toEqual(alone)
    expect(alone.length).toBeGreaterThan(1)
    // highest first, lowest last: the fat line falls across the plot instead of lying on its floor
    const ys = container.querySelector('.cright polyline').getAttribute('points').split(' ').map(p => Number(p.split(',')[1]))
    expect(ys[0]).toBeLessThan(40)
    expect(ys[2]).toBeGreaterThan(90)
  })

  it('draws the same chart as before without points for it', () => {
    show(null)
    const before = container.innerHTML
    show(line([]))
    expect(container.innerHTML).toBe(before)
    expect(container.querySelector('.cright')).toBeNull()
  })

  it('says both values of a day, and the one there is on a day with one', () => {
    show(line(fat), { axes: false })
    expect(hoverAt(0)).toBe(`${fmtDate('2026-01-01', true)} · 80 kg · Body fat 20 %`)
    expect(hoverAt(170)).toBe(`${fmtDate('2026-01-08', true)} · 81 kg`)
    expect(hoverAt(78)).toBe(`${fmtDate('2026-01-04', true)} · Body fat 19 %`)
  })

  it('reads the second line out with its name and unit, and the goal in the first one\'s', () => {
    show(line(fat), { goal: 75 })
    const aria = container.querySelector('svg').getAttribute('aria-label')
    expect(aria).toContain('Body fat 20 % to 18 %')
    expect(aria).toContain('Goal 75 kg')
  })

  it('says the days of the second line when they are not the first one\'s', () => {
    show(line([point(2026, 1, 4, 20), point(2026, 1, 8, 19)]))
    expect(container.querySelector('svg').getAttribute('aria-label'))
      .toContain(`Body fat ${fmtDate('2026-01-04', true)} 20 % to ${fmtDate('2026-01-08', true)} 19 %`)
  })

  it('never writes a tick twice when the second line hardly moves', () => {
    for (const ys of [[20, 20.1], [20.03, 20.06], [19.2, 19.7], [20, 20]]) {
      show(line([point(2026, 1, 1, ys[0]), point(2026, 1, 15, ys[1])]))
      const ticks = rightTicks().map(parseFloat)
      expect(ticks.length).toBeGreaterThan(1)
      const gaps = ticks.slice(1).map((v, i) => (v - ticks[i]).toFixed(2))
      expect(new Set(gaps).size).toBe(1)
      expect(Number(gaps[0])).toBeGreaterThan(0)
    }
  })

  it('draws a dot for a single reading', () => {
    show(line([fat[0]]))
    expect(container.querySelector('.cright polyline')).toBeNull()
    expect(container.querySelectorAll('.cright circle')).toHaveLength(1)
  })
})

describe('a trend through jumpy readings', () => {
  it('draws the trend as the line and the readings as dots, and says both', () => {
    const trend = [{ ...firstPoints[0], y: 80 }, { ...firstPoints[1], y: 80.5 }]
    act(() => root.render(<LineChart points={firstPoints} trend={trend} unit="kg" ariaLabel="Body weight" />))
    expect(container.querySelectorAll('.cdot')).toHaveLength(2)
    expect(container.querySelector('svg').getAttribute('aria-label')).toContain('Trend 80 kg to 80.5 kg')
    act(() => root.render(<LineChart points={firstPoints} unit="kg" ariaLabel="Body weight" />))
    expect(container.querySelectorAll('.cdot')).toHaveLength(0)
  })
})

describe('a chart that hands its day to the page', () => {
  const picks = []
  const onPick = day => picks.push(day)
  const trend = [{ ...firstPoints[0], y: 80.4 }, { ...firstPoints[1], y: 81 }]
  const right = { points: [{ ...firstPoints[1], y: 21 }], color: 'red', unit: '%', label: 'Body fat' }
  const draw = points => void act(() => root.render(<LineChart points={points} trend={trend} right={right} unit="kg" onPick={onPick} />))
  // happy-dom's own TouchEvent has no say over when it happened.
  const fire = (type, { x = 0, at = 0 } = {}) => {
    const e = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(e, 'timeStamp', { value: at })
    Object.defineProperty(e, 'touches', { value: type === 'touchstart' || type === 'touchmove' ? [{ clientX: x }] : [] })
    act(() => void container.querySelector('.chart-i').dispatchEvent(e))
    return e
  }
  beforeEach(() => {
    picks.length = 0
    draw(firstPoints)
  })

  it('says the day with its own values only, and has no pop-up', () => {
    fire('touchstart')
    expect(picks).toEqual([{ d: '2026-01-01', y: 80, trend: 80.4, right: undefined }])
    fire('touchmove', { x: 400 })
    expect(picks.at(-1)).toEqual({ d: '2026-01-15', y: 82, trend: 81, right: 21 })
    expect(container.querySelector('.ctip')).toBeNull()
    expect(container.querySelector('.cvl')).not.toBeNull()
  })

  it('ends with the finger after a drag or a hold, and keeps the mouse events after it from picking again', () => {
    fire('touchstart')
    fire('touchmove', { x: 400, at: 50 })
    expect(fire('touchend', { at: 90 }).defaultPrevented).toBe(true)
    expect(picks.at(-1)).toBeNull()
    fire('touchstart', { at: 1000 })
    expect(fire('touchend', { at: 1900 }).defaultPrevented).toBe(true)
    expect(picks.at(-1)).toBeNull()
  })

  it('has no mark a finger could land on, which would lose the touch when the mark goes', () => {
    fire('touchstart')
    expect(container.querySelector('.cvl').closest('g').getAttribute('pointer-events')).toBe('none')
  })

  it('stays after a tap, until the pointer is elsewhere', () => {
    fire('touchstart')
    expect(fire('touchend', { at: 80 }).defaultPrevented).toBe(false)
    expect(picks.at(-1)).toMatchObject({ d: '2026-01-01' })
    act(() => void container.querySelector('.chart-i').dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body })))
    expect(picks.at(-1)).toBeNull()
  })

  it('ends when the page scrolls instead, with other points and with the chart', () => {
    fire('touchstart')
    fire('touchcancel')
    expect(picks.at(-1)).toBeNull()
    fire('touchstart')
    draw(nextPoints)
    expect(picks.at(-1)).toBeNull()
    fire('touchstart')
    expect(picks.at(-1)).toMatchObject({ d: '2026-02-01' })
    void act(() => root.render(null))
    expect(picks.at(-1)).toBeNull()
  })
})

// Every chart on screen has to carry a name; a new call site that forgets one is what this stops.
// Walked from the tree rather than a list of files, so a chart added in a new file cannot slip in
// unnamed the way four view files here did (sheets.tsx and five Stats branches were among them).
describe('every LineChart call site names its chart', () => {
  const files = sourceFiles(/\.(jsx|js|tsx|ts)$/).filter(f => readFileSync(resolve(process.cwd(), f), 'utf8').includes('<LineChart'))

  it('finds the charts, so an empty run is not a pass', () => {
    expect(files.length).toBeGreaterThanOrEqual(4)
  })

  for (const f of files) {
    it(f + ' names every chart', () => {
      const src = readFileSync(resolve(process.cwd(), f), 'utf8')
      const tags = src.match(/<LineChart\b[\s\S]*?\/>/g) || []
      expect(tags.length).toBeGreaterThan(0)
      for (const tag of tags) expect(tag).toMatch(/ariaLabel=\{/)
    })
  }
})

describe('how far a point can be off', () => {
  const tape = e => [
    { ...point(2026, 1, 1, 90), e },
    { ...point(2026, 2, 1, 89), e }
  ]
  it('is a band around the line, with a dot on each point and room for it in the scale', () => {
    act(() => root.render(<LineChart points={tape(3)} color="red" />))
    const ys = container.querySelector('.cband').getAttribute('points').split(' ').map(p => Number(p.split(',')[1]))
    expect(ys).toHaveLength(4)
    expect(Math.min(...ys)).toBeGreaterThan(0)
    expect(Math.max(...ys)).toBeLessThan(128)
    // The band is taller than the line falls.
    expect(ys[3] - ys[0]).toBeGreaterThan(ys[1] - ys[0])
    expect(container.querySelectorAll('circle[r="2.6"]')).toHaveLength(2)
  })
  it('is not drawn where nothing says so', () => {
    act(() => root.render(<LineChart points={tape(undefined)} color="red" />))
    expect(container.querySelector('.cband')).toBeNull()
  })
})
