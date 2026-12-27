// @vitest-environment happy-dom
// Home's first card with a loop or a coach week (#601): today's session, what is next up in one line that opens
// Lift's Schedule, and nothing of the round or its order. Which routine that is, is core/next-up.ts's (its test).
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.ts'
import { startFlow } from '../sheets.tsx'
import { PLAN_VIEW_KEY } from '../lib/plan-view.ts'
import { todayISO, isoOf, DAYN } from '@forklift/core/format'
import Home from './Home.tsx'

vi.mock('../components/FoodHome.tsx', () => ({ default: () => null, foodOnHome: () => false })) // asks the server
const nav = vi.fn()
vi.mock('react-router-dom', () => ({ useNavigate: () => nav }))
vi.mock('../sheets.tsx', () => ({
  bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '',
}))

const routines = [
  { id: 'd1', name: 'US W1 D1', emoji: null, ex: [{ id: '0025' }] },
  { id: 'd2', name: 'US W1 D2', emoji: null, ex: [{ id: '0025' }] },
  { id: 'd3', name: 'US W1 D3', emoji: null, ex: [{ id: '0025' }] },
  { id: 'own', name: 'Core', emoji: null, ex: [{ id: '0025' }] },
]
// Home reads the clock, so the queue is pinned relative to the real today: applied three days
// ago, active since the day before yesterday, its logged session on a day that is not today.
const SINCE = Date.now() - 3 * 86400000
const daysFromToday = n => { const d = new Date(todayISO() + 'T12:00:00'); d.setDate(d.getDate() + n); return isoOf(d) }
const queue = (over = {}) => ({ ids: ['d1', 'd2', 'd3'], since: SINCE, startsOn: daysFromToday(-2), label: 'US W1', ...over })
const logged = id => {
  const start = SINCE + 3600000
  return { id: 'w-' + id, d: isoOf(new Date(start)), start, end: start + 3600000, routineIds: [id], routineId: id, name: routines.find(r => r.id === id).name, entries: [] }
}

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  startFlow.mockClear()
  nav.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const setS = (over = {}) => useStore.setState(s => ({
  S: { ...s.S, routines, week: {}, dayPlan: {}, workouts: [], active: null, queue: queue(), rotation: null, scheduleMode: null, ...over }, user: null,
}))
const loop = (over = {}) => ({
  scheduleMode: 'rotation',
  rotation: { id: 'r1', sequence: ['d1', 'd2', 'd3'], label: '' },
  queue: queue({ label: '', rotationId: 'r1' }),
  ...over,
})
const mount = () => act(() => root.render(<Home />))
const nextUp = () => host.querySelector('.next-up-w')?.textContent
const todayTitle = () => host.querySelector('.today-row .ttl')?.textContent
const tag = () => host.querySelector('.today-row .tag')?.textContent
const card = () => [...host.querySelectorAll('.card .card-head-sub')].map(e => e.textContent).find(x => x.includes('this week'))
const shortDay = n => DAYN[new Date(daysFromToday(n) + 'T12:00:00').getDay()].slice(0, 3)
const doneToday = (id, name, start = Date.now() - 60000) =>
  ({ id: 'w-today' + id, d: todayISO(), start, end: start + 1000, routineIds: id ? [id] : [], routineId: id, name: name || routines.find(r => r.id === id).name, entries: [] })

describe('Home: the first card in a coach week', () => {
  it('shows today\'s session and the one after it, no list of the week and no weekday dots', () => {
    setS()
    mount()
    expect(todayTitle()).toBe('US W1 D1')
    expect(tag()).toBe('Start')
    expect(nextUp()).toBe('US W1 D2')
    expect(host.querySelectorAll('.wday').length).toBe(0)
    expect(host.querySelector('.today-card').textContent).not.toContain('US W1 D3')
    expect(host.querySelector('.today-head .wkleft').textContent).toBe('3 of 3 left this week')
  })

  it('goes on in order once one is done', () => {
    setS({ workouts: [logged('d1')] })
    mount()
    expect(todayTitle()).toBe('US W1 D2')
    expect(nextUp()).toBe('US W1 D3')
  })

  it('names the day a coming week starts, with today a rest day', () => {
    setS({ queue: queue({ startsOn: daysFromToday(2) }) })
    mount()
    expect(todayTitle()).toBe('Rest day')
    expect(nextUp()).toBe('US W1 D1 · ' + shortDay(2))
  })

  it('has no next line once the week is done, and the day goes back to the weekday plan', () => {
    const workouts = [logged('d1'), logged('d2'), logged('d3')]
    setS({ workouts })
    mount()
    expect(todayTitle()).toBe('Nothing planned')
    expect(host.querySelector('.next-up')).toBeNull()
    expect(host.querySelector('.wkleft').textContent).toBe('All done this week')
    act(() => setS({ workouts, week: { [new Date().getDay()]: ['own'] } }))
    expect(todayTitle()).toBe('Core')
  })

  it('own routines on the weekday ride along beside the queue session', () => {
    setS({ week: { [new Date().getDay()]: ['own'] } })
    mount()
    expect(todayTitle()).toBe('US W1 D1 + Core')
  })

  it('a malformed queue from another client shows the weekday dots, never an empty card', () => {
    setS({ queue: { ids: 'd1' }, week: { [new Date().getDay()]: ['own'] } })
    mount()
    expect(host.querySelectorAll('.week .wday').length).toBe(7)
    expect(todayTitle()).toBe('Core')
  })

  it('without a queue the weekday dots are back', () => {
    setS({ queue: null })
    mount()
    expect(host.querySelectorAll('.wday').length).toBe(7)
  })
})

describe('Home: the first card with your own loop', () => {
  it('a day off: rest, and the planned day that comes next', () => {
    setS(loop({ dayPlan: { [todayISO()]: 'rest', [daysFromToday(2)]: 'd3' } }))
    mount()
    expect(todayTitle()).toBe('Rest day')
    expect(nextUp()).toBe('US W1 D3 · ' + shortDay(2))
    expect(host.querySelector('.today-card').textContent).not.toMatch(/round|Rotation/)
  })

  it('says tomorrow, and nothing of a day when none is set', () => {
    setS(loop({ dayPlan: { [daysFromToday(1)]: 'd3' } }))
    mount()
    expect(nextUp()).toBe('US W1 D3 · tomorrow')
    act(() => setS(loop()))
    expect(nextUp()).toBe('US W1 D2')
  })

  it('the line opens Lift on its Schedule, whatever view was open last', () => {
    localStorage.setItem(PLAN_VIEW_KEY, 'exercises')
    setS(loop())
    mount()
    act(() => host.querySelector('.next-up').click())
    expect(nav).toHaveBeenCalledWith('/plan')
    expect(localStorage.getItem(PLAN_VIEW_KEY)).toBe('schedule')
  })

  it('a day set by hand is the day\'s own, not a rescheduled one; in a coach week it is', () => {
    const dayPlan = { [todayISO()]: 'd3' }
    setS(loop({ dayPlan }))
    mount()
    expect(todayTitle()).toBe('US W1 D3')
    act(() => setS({ dayPlan }))
    expect(todayTitle()).toBe('US W1 D3 · rescheduled')
  })

  it('while a workout runs, what comes after it', () => {
    setS(loop({ active: { id: 'a', name: 'US W1 D1', start: Date.now(), cur: 0, entries: [], routineIds: ['d1'] } }))
    mount()
    expect(todayTitle()).toBe('US W1 D1')
    expect(tag()).toBe('Resume')
    expect(nextUp()).toBe('US W1 D2')
  })

  it('chosen with nothing built yet: nothing planned, and the way to Lift', () => {
    setS({ queue: null, scheduleMode: 'rotation' })
    mount()
    expect(host.querySelectorAll('.wday').length).toBe(0)
    expect(todayTitle()).toBe('Nothing planned')
    expect(host.querySelector('.next-up')).toBeNull()
    expect(host.textContent).toContain('Your loop has no routines yet.')
    act(() => setS({ queue: null, scheduleMode: 'rotation', rotation: { id: 'r1', sequence: ['d1'], label: '' } }))
    expect(host.textContent).toContain('Your loop is not running.')
  })
})

describe('Home: today once something was trained', () => {
  it('a session of the loop or the coach week done today: done, and the next one is next up', () => {
    for (const plan of [{}, loop()]) {
      setS({ ...plan, workouts: [doneToday('d1')] })
      mount()
      expect(todayTitle()).toBe('US W1 D1')
      expect(tag()).toBe('Done')
      expect(nextUp()).toBe('US W1 D2')
      expect(host.textContent).toContain('Start another workout')
    }
  })

  it('your own routine beside it is still to do', () => {
    setS({ workouts: [doneToday('d1')], week: { [new Date().getDay()]: ['own'] } })
    mount()
    expect(todayTitle()).toBe('Core')
    expect(host.textContent).toContain('Choose a different workout')
    act(() => host.querySelector('.today-row').click())
    expect(startFlow).toHaveBeenCalledWith(['own'])
    act(() => setS({ workouts: [doneToday('d1'), doneToday('own')], week: { [new Date().getDay()]: ['own'] } }))
    expect(host.querySelectorAll('.today-row .tag')).toHaveLength(2)
    expect(host.textContent).toContain('Start another workout')
  })

  it('says nothing of a short or an easy session: those are where a workout is started (#627)', () => {
    setS({ queue: null, week: { [new Date().getDay()]: ['own'] } })
    void mount()
    expect([...host.querySelectorAll('.today-acts button')].map(b => b.textContent)).toEqual(['Choose a different workout', 'Rest today'])
  })

  it('a freestyle session on a planned day leaves the plan offered', () => {
    setS({ queue: null, week: { [new Date().getDay()]: ['own'] }, workouts: [doneToday(null, 'Freestyle')] })
    mount()
    expect(todayTitle()).toBe('Core')
    expect(tag()).toBe('Start')
  })

  it('the loop started over after a session today: it runs today, from its first session', () => {
    setS(loop({
      queue: queue({ since: Date.now() - 1000, startsOn: todayISO(), label: '', rotationId: 'r1', strict: true }),
      workouts: [doneToday('d1')],
    }))
    mount()
    expect(todayTitle()).toBe('US W1 D1')
    expect(tag()).toBe('Start')
  })

  it('a pin done on an earlier day of this week reads as no override', () => {
    // Yesterday and today share a week that starts on Sunday, unless today is Sunday.
    const yesterday = daysFromToday(-1), start = new Date(yesterday + 'T12:00:00').getTime()
    const done = { ...logged('d1'), d: yesterday, start, end: start + 3600000 }
    setS({ dayPlan: { [todayISO()]: 'd1' }, workouts: [done], weekStart: new Date().getDay() === 0 ? 1 : 0 })
    mount()
    expect(todayTitle()).toBe('US W1 D2')
  })
})

describe('Home: the week card beside a queue', () => {
  it('counts the coach sessions done, wherever in the calendar they fell', () => {
    // Ran long: the queue applied ten days ago and D1 logged the day after — never in this
    // calendar week, whichever weekday today is, so a calendar-week count would show 0 / 3.
    const since = Date.now() - 10 * 86400000, start = since + 3600000
    setS({ queue: queue({ since, startsOn: daysFromToday(-9) }), workouts: [{ ...logged('d1'), d: isoOf(new Date(start)), start, end: start + 3600000 }] })
    mount()
    expect(card()).toMatch(/^1 \/ 3 this week · 1 workout total$/)
  })

  it('counts your own day beside it, planned and done', () => {
    setS({ week: { [new Date().getDay()]: ['own'] }, workouts: [logged('d1'), doneToday('own')] })
    mount()
    expect(card()).toMatch(/^2 \/ 4 this week · 2 workouts total$/)
  })

  it('says only what is done this week in your own loop, as the line beside Today does (#620)', () => {
    // One of a round that began last week, which a round's count would still have.
    const d = daysFromToday(-8), start = new Date(d + 'T12:00:00').getTime()
    const before = { ...logged('d1'), d, start, end: start + 3600000 }
    setS(loop({ week: { [new Date().getDay()]: ['own'] }, weekTarget: 4, workouts: [before, doneToday('d2')], queue: queue({ label: '', rotationId: 'r1', since: start - 1, startsOn: d }) }))
    void mount()
    expect(card()).toBe('1 this week · 2 workouts total')
    expect(host.querySelector('.wkleft').textContent).toBe('1 done this week')
    setS(loop({ workouts: [] }))
    void mount()
    expect(card()).toBe('0 this week · 0 workouts total')
  })
})
