// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const file = vi.hoisted(() => ({ h: null, ask: vi.fn(async () => {}) }))
vi.mock('../lib/use-health-file.ts', () => ({ useHealthFile: () => file.h }))
vi.mock('../lib/health-sync.ts', async real => ({ ...(await real()), askWalkNumbers: file.ask }))

import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { activitiesOf } from '../lib/activities.ts'
import WalkCard from './WalkCard.tsx'

const NOW = new Date(2026, 10, 12, 20, 0).getTime()
const walk = (h, min, more = {}) => {
  const start = new Date(2026, 10, 12, h, 0).getTime()
  return { start, end: start + min * 60e3, d: '2026-11-12', origin: 'com.watch.app', title: 'Walk', ...more }
}
let host, root
const Shown = () => <WalkCard S={useStore(s => s.S)} />
const show = () => { act(() => { root.render(<Shown />) }) }
const button = name => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === name)
const tap = name => act(async () => { button(name).click() })
const log = () => activitiesOf(useStore.getState().S)

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  useStore.getState().update(s => { s.activities = {}; s.workouts = []; s.unit = 'kg' })
  file.h = { readSport: true, walkNumbers: true, walkAsked: false, walks: [walk(18, 34, { kcal: 121, km: 2.43 }), walk(8, 20)] }
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers() })

describe('the walk card on Home', () => {
  it('says what was measured, and that it is an estimate', () => {
    show()
    expect(host.textContent).toContain('Walk · 34 min')
    expect(host.textContent).toContain('Today · 6:00\u00a0PM · 2.4 km')
    expect(host.textContent).toContain('Estimated: about 121 kcal above rest')
    expect(host.textContent).toContain('1 more')
  })

  it('says when rest is in the calories, and nothing when there are none', () => {
    file.h.walks = [walk(18, 34, { kcalWithRest: 170 })]
    show()
    expect(host.textContent).toContain('about 170 kcal, rest included')
    file.h = { ...file.h, walks: [walk(18, 34)] }
    show()
    expect(host.textContent).not.toContain('kcal')
  })

  it('adds one and refuses the next, a tap each, and then has nothing to ask', async () => {
    show()
    await tap('Add')
    expect(log()).toMatchObject([{ sport: 'walk', min: 34, kcal: 121 }])
    expect(host.textContent).toContain('Walk · 20 min')
    await tap('No') // still the same double tap
    expect(host.textContent).toContain('Walk · 20 min')
    vi.setSystemTime(NOW + 1000)
    await tap('No')
    expect(log()).toHaveLength(1)
    expect(host.innerHTML).toBe('')
  })

  it('takes an answer back', async () => {
    file.h.walks = [walk(18, 34)]
    show()
    await tap('No')
    expect(host.innerHTML).toBe('')
    await act(async () => { useUI.getState().toastAction.run() })
    expect(host.textContent).toContain('Walk · 34 min')
  })

  it('asks for the calories only when they may not be read, and once', async () => {
    file.h.walks = [walk(8, 20)]
    show()
    expect(button('Show calories')).toBeUndefined()
    file.h = { ...file.h, walkNumbers: false }
    show()
    await tap('Show calories')
    expect(file.ask).toHaveBeenCalledOnce()
    file.h = { ...file.h, walkAsked: true }
    show()
    expect(button('Show calories')).toBeUndefined()
  })

  it('is not there with the switch off, or in a browser', () => {
    file.h.readSport = false
    show()
    expect(host.innerHTML).toBe('')
    file.h = null
    show()
    expect(host.innerHTML).toBe('')
  })
})
