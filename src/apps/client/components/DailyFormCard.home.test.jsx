// @vitest-environment happy-dom
// Home's Daily form card (#241): the phone's vitals, compact. It says nothing of today's answers, never walks the workout
// history for the insights (those stay on Stats), never makes the switch-on offer, and opens Stats.
import React, { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF } from '../store/useStore.ts'
import { todayISO } from '@forklift/core/format'

const perfSpy = vi.fn()
vi.mock('../lib/form-insights.ts', async orig => {
  const real = await orig()
  return { ...real, workoutPerformance: S => { perfSpy(S); return real.workoutPerformance(S) } }
})
const health = vi.hoisted(() => ({ file: null }))
vi.mock('../lib/use-health-file.ts', () => ({ useHealthFile: () => health.file }))
import DailyFormCard from './DailyFormCard.tsx'

let host, root
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  perfSpy.mockClear()
  health.file = null
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
})
afterEach(async () => { await act(async () => root.unmount()); host.remove() })

const S = extra => ({ ...JSON.parse(JSON.stringify(DEF)), ...extra })

it('nothing logged: no card on Home, not even the offer', async () => {
  await act(async () => root.render(<DailyFormCard S={S({})} compact onOpen={() => {}} />))
  expect(host.querySelector('[data-daily-form]')).toBe(null)
})

it("today's check-in alone: no card, and no verdict on it anywhere", async () => {
  const s = S({ dailyForm: true, dayForm: { [todayISO()]: { sleep: 1, energy: 1, fresh: 1, calm: 1, _ts: 1 } } })
  await act(async () => root.render(<DailyFormCard S={s} compact onOpen={() => {}} />))
  expect(host.querySelector('[data-daily-form]')).toBe(null)
  await act(async () => root.render(<DailyFormCard S={s} />))
  expect(host.querySelector('[data-daily-form] .card-head-title').textContent).toBe('How your days and your workouts line up')
})

it('the vitals: no insights walk, and a tap opens Stats', async () => {
  health.file = { readVitals: true, vitals: { days: { [todayISO()]: { sleepMin: 432 } } } }
  const open = vi.fn()
  await act(async () => root.render(<DailyFormCard S={S({ dailyForm: true })} compact onOpen={open} />))
  const card = host.querySelector('[data-daily-form]')
  expect(card.textContent).toContain('7 h 12 min')
  expect(card.querySelector('[data-insights]')).toBe(null)
  expect(card.textContent).not.toContain('Insights show up')
  expect(perfSpy).not.toHaveBeenCalled()
  await act(async () => card.querySelector('button').click())
  expect(open).toHaveBeenCalledOnce()
})
