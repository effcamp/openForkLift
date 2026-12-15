// @vitest-environment happy-dom
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { todayISO } from '@forklift/core/format'
import { calendarSheet } from '../sheets.tsx'

const mounted = []

function renderTop() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}

describe('Calendar canonical workout days', () => {
  let original

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    original = useStore.getState().S
    useUI.setState({ sheets: [] })
    document.body.innerHTML = ''
  })

  afterEach(() => {
    act(() => { mounted.splice(0).forEach(root => root.unmount()) })
    useStore.setState({ S: original })
  })

  it('keeps multiple legacy sessions on the heatmap fallback day clickable in Calendar', () => {
    const day = todayISO()
    const start = new Date(day + 'T09:00:00').getTime()
    useStore.setState({ S: {
      ...original,
      workouts: [
        { id: 'legacy-a', d: '', start, end: start + 15 * 60000, name: 'Legacy A', vol: 100, entries: [] },
        { id: 'legacy-b', d: 'not-a-day', start: start + 30 * 60000, end: start + 45 * 60000, name: 'Legacy B', vol: 200, entries: [] },
      ],
    } })

    calendarSheet(day)
    const host = renderTop()
    expect(host.textContent).toContain('2 workouts')
    const trainedDay = host.querySelector('button.cal-d.has')
    expect(trainedDay).toBeTruthy()

    act(() => trainedDay.click())
    const sessions = renderTop()
    expect(sessions.textContent).toContain('Legacy A')
    expect(sessions.textContent).toContain('Legacy B')
  })
})

describe('missed and moved planned days', () => {
  // A fixed clock, so the days below are always in the past whatever day the suite runs on.
  // Week of Monday 5 October 2026: Push planned Mon and Wed, trained Mon, Wed missed; Thu was
  // moved Push, and trained.
  const planState = () => ({
    ...JSON.parse(JSON.stringify(DEF)), weekStart: 1,
    routines: [{ id: 'r1', name: 'Push', ex: [] }], week: { 1: ['r1'], 3: ['r1'] },
    dayPlan: { '2026-10-08': 'r1' },
    workouts: [
      { id: 'p1', d: '2026-10-05', start: 1, end: 2, name: 'Push', routineId: 'r1', entries: [] },
      { id: 'p2', d: '2026-10-08', start: 3, end: 4, name: 'Push', routineId: 'r1', entries: [] },
    ],
  })
  const dayCell = (el, d) => [...el.querySelectorAll('.cal-d')].find(b => b.querySelector('span')?.textContent === String(d))
  let original

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 9, 22, 12))
    original = useStore.getState().S
    useUI.setState({ sheets: [] })
    document.body.innerHTML = ''
  })

  afterEach(() => {
    act(() => { mounted.splice(0).forEach(root => root.unmount()) })
    useStore.setState({ S: original })
    vi.useRealTimers()
  })

  it('a planned day gone by is a hollow dot, and a tap opens the day to plan it', () => {
    useStore.setState({ S: planState() })
    calendarSheet('2026-10-05')
    const el = renderTop()
    const wed = dayCell(el, 7)
    expect(wed.classList.contains('missed')).toBe(true)
    expect(wed.querySelector('i').className).toBe('miss')
    expect(wed.getAttribute('aria-label')).toMatch(/Missed plan$/)
    expect(el.querySelector('.cal-legend').textContent).toContain('Missed plan')
    // A planned day still to come is a plain planned dot.
    expect(dayCell(el, 26).querySelector('i').className).toBe('plan')
    act(() => wed.click())
    expect(useUI.getState().sheets.length).toBeGreaterThan(0)
    expect(el.querySelector('.cal-wk')).toBe(null)
  })

  it('a moved day that was trained keeps an orange hint, the others plain', () => {
    useStore.setState({ S: planState() })
    calendarSheet('2026-10-05')
    const el = renderTop()
    expect(dayCell(el, 8).querySelector('i').className).toBe('done moved')
    expect(dayCell(el, 5).querySelector('i').className).toBe('done')
    const css = readFileSync(resolve(process.cwd(), 'index.css'), 'utf8')
    expect(css).toMatch(/\.cal-d i\.miss[^{]*\{[^}]*box-shadow/)
    expect(css).toMatch(/\.cal-d i\.moved\{outline/)
  })
})
