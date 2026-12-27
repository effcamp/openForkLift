// @vitest-environment happy-dom
// "Rest today" under Home's today row (core/rest-day.ts): the day goes free without moving the
// rotation, and "Train after all" (or the toast's Undo) brings the session back.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { todayISO } from '@forklift/core/format'
import { addDays } from '@forklift/core/time'
import Home from './Home.tsx'

vi.mock('../components/FoodHome.tsx', () => ({ default: () => null, foodOnHome: () => false })) // asks the server
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.tsx', () => ({
  bwSheet: vi.fn(), goalSheet: vi.fn(), dayOverrideSheet: vi.fn(),
  calendarSheet: vi.fn(), startFlow: vi.fn(), bwDeltaColor: () => '', weighInsSheet: vi.fn(),
}))

const routines = [
  { id: 'sa', name: 'Squat A', emoji: null, ex: [{ id: '0025' }] },
  { id: 'ba', name: 'Bench A', emoji: null, ex: [{ id: '0025' }] },
]
const rotation = {
  rotation: { id: 'rot', sequence: ['sa', 'ba'], label: '' },
  queue: { ids: ['sa', 'ba'], since: Date.now() - 1000, startsOn: todayISO(), label: '', rotationId: 'rot' },
}

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => { root.unmount(); useUI.getState().dismissToast() }); host.remove() })

const mount = (over = {}) => {
  useStore.setState(s => ({
    S: { ...s.S, routines, week: {}, dayPlan: {}, workouts: [], active: null, queue: null, rotation: null, scheduleMode: null, ...over },
    user: null,
  }))
  act(() => { root.render(<Home />) })
}
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.includes(text))
const tap = text => act(() => { button(text).dispatchEvent(new MouseEvent('click', { bubbles: true })) })
const title = () => host.querySelector('.today-row .ttl').textContent
const nextUp = () => host.querySelector('.next-up-w').textContent
const plan = () => useStore.getState().S.dayPlan

describe('Home — rest today', () => {
  it('makes today a rest day in a rotation, with the session still up next', () => {
    mount(rotation)
    expect(title()).toBe('Squat A')
    tap('Rest today')
    expect(title()).toBe('Rest day')
    expect(nextUp()).toBe('Squat A')
    expect(plan()).toEqual({ [todayISO()]: 'rest' })
    expect(button('Rest today')).toBeFalsy()
    expect(useUI.getState().toastMsg).toBe('Rest day. Squat A stays up next.')
  })

  it('brings the session back on a second wind', () => {
    mount({ ...rotation, dayPlan: { [todayISO()]: 'rest' } })
    tap('Train after all')
    expect(title()).toBe('Squat A')
    expect(plan()).toEqual({})
    expect(button('Rest today')).toBeTruthy()
  })

  it('Undo puts back what the day held, a routine picked for it included', () => {
    mount({ ...rotation, dayPlan: { [todayISO()]: 'ba' } })
    expect(title()).toContain('Bench A')
    tap('Rest today')
    expect(plan()).toEqual({ [todayISO()]: 'rest', [addDays(todayISO(), 1)]: 'ba' })
    expect(useUI.getState().toastMsg).toBe('Rest day. Bench A moves to tomorrow.')
    expect(nextUp()).toBe('Bench A · tomorrow')
    act(() => { useUI.getState().runToastAction() })
    expect(plan()).toEqual({ [todayISO()]: 'ba' })
    expect(title()).toContain('Bench A')
  })

  it('works on fixed weekdays too, and is not offered on a day with nothing planned', () => {
    mount({ week: { [new Date().getDay()]: ['sa'] } })
    tap('Rest today')
    expect(title()).toBe('Rest day')
    expect(button('Train after all')).toBeTruthy()
    mount()
    expect(button('Rest today')).toBeFalsy()
    expect(button('Train after all')).toBeFalsy()
  })

  it('is gone while a workout runs', () => {
    mount({ ...rotation, active: { id: 'a', name: 'Squat A', start: Date.now(), cur: 0, entries: [] } })
    expect(button('Rest today')).toBeFalsy()
  })
})
