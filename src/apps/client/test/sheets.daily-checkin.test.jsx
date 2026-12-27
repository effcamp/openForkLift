// @vitest-environment happy-dom
// The daily-form check-in before a workout (v1.4.5, lib/daily-form.ts): only when switched on,
// every answer optional, and nothing about the workout goes by them (#549).
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { startFlow } from '../sheets.tsx'
import DailyCheckin from '../components/DailyCheckin.tsx'
import { isWarmupRow } from '@forklift/core/workout-model'

const BENCH = '0025'
const clone = v => JSON.parse(JSON.stringify(v))
const S = () => useStore.getState().S
const mounted = []
function mountTopSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  return host
}
const button = (host, text) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)

function install(extra = {}) {
  const st = clone(DEF)
  Object.assign(st, {
    routines: [{ id: 'A', name: 'Push', emoji: 'dumbbell', ex: [{ id: BENCH, sets: 3, reps: 5, weight: 80 }] }],
    week: {}, dayPlan: {}, active: null, workouts: [], weighIn: false,
  }, extra)
  useStore.setState({ S: st, user: null })
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-06T12:00:00'))
  useUI.setState({ sheets: [], toasts: [] })
})
afterEach(() => {
  mounted.splice(0).forEach(r => act(() => r.unmount()))
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('the daily check-in on Start', () => {
  it('is not there until it is switched on: Start starts', () => {
    install()
    act(() => startFlow(['A']))
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(S().active).not.toBeNull()
  })

  it('switched on, it asks first; Skip starts the session as planned and stores nothing', () => {
    install({ dailyForm: true })
    act(() => startFlow(['A']))
    expect(S().active).toBeNull()
    const host = mountTopSheet()
    expect(host.querySelectorAll('.dfc-pick')).toHaveLength(6)
    act(() => button(host, 'Skip for today').click())
    expect(S().active).not.toBeNull()
    expect(S().dayForm).toEqual({})
    // For today is for today: neither Home nor the next start asks again.
    expect(S().dailyFormDay).toBe('2026-11-06')
    act(() => useStore.setState({ S: { ...S(), active: null } }))
    act(() => useUI.setState({ sheets: [] }))
    act(() => startFlow(['A']))
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(S().active).not.toBeNull()
  })

  it('Start works without answering, and stores nothing', () => {
    install({ dailyForm: true })
    act(() => startFlow(['A']))
    const host = mountTopSheet()
    act(() => button(host, 'Start without answering').click())
    expect(S().active).not.toBeNull()
    expect([S().dayForm, S().dailyFormDay]).toEqual([{}, null])
  })

  it('put away on Home, it does not ask', () => {
    install({ dailyForm: true, dailyFormDay: '2026-11-06' })
    act(() => startFlow(['A']))
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(S().active).not.toBeNull()
  })

  it('sore, and where: kept for today', () => {
    install({ dailyForm: true })
    act(() => startFlow(['A']))
    const host = mountTopSheet()
    act(() => button(host, 'Sore').click())
    act(() => button(host, 'Quads').click())
    act(() => button(host, 'Start workout').click())
    expect(S().dayForm['2026-11-06']).toEqual({ energy: 5, fresh: 1, calm: 5, where: ['quads'], freshAt: expect.any(Number), _ts: expect.any(Number) })
  })

  it('a good day: the answers are kept for today and nothing about the session changes', () => {
    install({ dailyForm: true })
    act(() => startFlow(['A']))
    const host = mountTopSheet()
    act(() => button(host, 'All good').click())
    act(() => button(host, 'Slept well').click())
    act(() => button(host, 'Start workout').click())
    expect(S().dayForm['2026-11-06']).toEqual({ sleep: 5, energy: 5, fresh: 5, calm: 5, sleepTapped: true, freshAt: expect.any(Number), _ts: expect.any(Number) })
    const work = S().active.entries[0].sets.filter(r => !isWarmupRow(r))
    expect(work.every(r => r.w === 80)).toBe(true)
    expect(S().active.noProg).toBeUndefined()
  })

  it('a rough day is kept too, and nothing is said or offered', () => {
    install({ dailyForm: true })
    act(() => startFlow(['A']))
    const host = mountTopSheet()
    for (const wrong of ['Tired', 'Sore', 'Stressed or headache', 'Slept badly']) act(() => button(host, wrong).click())
    expect(host.textContent).not.toMatch(/rough|easy|easier|lighter|fewer/i)
    act(() => button(host, 'Start workout').click())
    expect(S().dayForm['2026-11-06']).toMatchObject({ sleep: 1, energy: 1, fresh: 1, calm: 1 })
    expect(S().dayForm['2026-11-06']).not.toHaveProperty('lighter')
    expect(S().active.entries[0].sets.filter(r => !isWarmupRow(r)).map(r => r.w)).toEqual([80, 80, 80])
    for (const mark of ['noProg', 'lighter', 'easy']) expect(S().active).not.toHaveProperty(mark)
  })

  it('a short or easy workout is asked about too, and starts as it was left on its sheet', () => {
    install({ dailyForm: true })
    const entries = [{ id: BENCH, target: { sets: 2, reps: 5, weight: 80 }, easy: true, sets: [{ w: 70, r: 5, done: false }] }]
    act(() => startFlow(['A'], { short: 20, easy: true, entries }))
    const host = mountTopSheet()
    act(() => button(host, 'Sore').click())
    act(() => button(host, 'Start workout').click())
    expect(S().active).toMatchObject({ short: 20, easy: true, entries })
  })

  it('asks once a day: the second workout of the day starts straight away', () => {
    install({ dailyForm: true, dayForm: { '2026-11-06': { energy: 3, _ts: 1 } } })
    act(() => startFlow(['A']))
    expect(useUI.getState().sheets).toHaveLength(0)
    expect(S().active).not.toBeNull()
  })
})

describe('the answers on the sheet', () => {
  let done
  async function open(min) {
    done = null
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    mounted.push(root)
    const sleep = min === undefined ? null : Promise.resolve(min)
    await act(async () => root.render(<DailyCheckin sleep={sleep} onDone={r => { done = r }} onSkip={() => {}} />))
    return host
  }
  const tap = (host, text) => { act(() => button(host, text).click()) }
  const start = host => { tap(host, 'Start workout'); return done }

  it('are the card’s: a second tap takes one back, and the last one leaves no answer', async () => {
    const host = await open()
    tap(host, 'Tired')
    tap(host, 'Sore')
    tap(host, 'Tired')
    expect(start(host)).toMatchObject({ sleep: null, energy: 5, fresh: 1, calm: 5, sleepHours: null })
    tap(host, 'Sore')
    expect(button(host, 'Start without answering')).toBeTruthy()
  })

  it('the hours measured are shown and kept beside the answer, whatever is said of the night', async () => {
    const host = await open(324)
    expect(host.textContent).toContain('5 h 24 min')
    expect(button(host, 'Start without answering')).toBeTruthy()
    tap(host, 'Slept well')
    expect(start(host)).toMatchObject({ sleep: 5, sleepHours: 5.4, sleepTapped: true, energy: null })
  })
})
