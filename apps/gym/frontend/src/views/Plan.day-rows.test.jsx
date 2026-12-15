// @vitest-environment happy-dom
// Plan → Schedule → This week (v1.3.11): one row per weekday, whatever is on it. #276 had moved
// "add a second routine" into a small ＋ in a planned day's header; the day's own picker now does
// all of it (one routine, several for a combined day, or a rest day), so every day is one
// tappable row that opens it, planned or not.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Plan from './Plan.tsx'
import { dayAssignSheet } from '../sheets.tsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null, nav: null }
  state.snapshot = () => ({
    S: state.S,
    user: null,
    update: mut => {
      const next = structuredClone(state.S)
      mut(next)
      state.S = next
    },
  })
  return state
})
vi.mock('../store/gym-records.ts', () => import('../test-utils/gym-records.ts'))
vi.mock('../store/useStore.ts', () => {
  const useStore = selector => (selector ? selector(mocks.snapshot()) : mocks.snapshot())
  useStore.getState = mocks.snapshot
  return { useStore, DEF: { reminder: { time: '17:30' } }, hasData: () => false }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav }))
vi.mock('../lib/mobile.ts', () => ({ MOBILE: false, isAndroid: () => Promise.resolve(false), shareExport: vi.fn(), syncReminder: vi.fn() }))
vi.mock('../sheets.tsx', () => ({
  dayAssignSheet: vi.fn(), menuSheet: vi.fn(), confirmSheet: vi.fn(),
}))

let host, root
beforeEach(() => {
  vi.clearAllMocks()
  localStorage.removeItem('gym_plan_view')
  mocks.nav = vi.fn()
  mocks.S = {
    unit: 'kg', workouts: [], exWeights: {}, week: { 1: ['r1'] }, dayPlan: {},
    routines: [{ id: 'r1', name: 'Push', emoji: null, ex: [] }, { id: 'r2', name: 'Pull', emoji: null, ex: [] }],
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const mount = () => act(() => root.render(<Plan />))
const day = name => host.querySelector(`.plan-day[aria-label="${name}"]`)

describe('Plan — the weekday rows', () => {
  it('a planned day is one row with no buttons of its own; a tap opens the day’s picker', () => {
    mount()
    const monday = day('Monday')
    expect(monday.querySelector('.tt').textContent).toBe('Push')
    expect(monday.querySelectorAll('button').length).toBe(0)
    act(() => monday.click())
    expect(dayAssignSheet).toHaveBeenCalledWith(1)
  })

  it('an empty day is a rest day that asks to be planned, and opens the same picker', () => {
    mount()
    const tuesday = day('Tuesday')
    expect(tuesday.textContent).toContain('Rest day')
    expect(tuesday.textContent).toContain('Tap to plan something')
    act(() => tuesday.click())
    expect(dayAssignSheet).toHaveBeenCalledWith(2)
  })

  it('opens on the keyboard too', () => {
    mount()
    act(() => { day('Friday').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(dayAssignSheet).toHaveBeenCalledWith(5)
  })
})
