// @vitest-environment happy-dom
// What a workout no longer asks for: warm-ups you went past, a rest after a walk, and a keyboard to say how hard a
// set was.
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Entry, SetRow, State } from '@forklift/core/model'
import RestTimer from '../components/RestTimer.tsx'
import { nextSetAfter } from '../lib/rest-next.ts'
import { finishWorkoutSheet } from '../sheets.tsx'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import Workout from './Workout.tsx'

vi.mock('../lib/sound.ts')
vi.mock('../lib/api.ts', () => ({ api: () => Promise.resolve({}) }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const [BENCH, CURL, WALK] = ['0025', '0031', '0685'] as const
const warm: SetRow = { w: 20, r: 8, done: false, phase: 'warmup' }
const work: SetRow = { w: 40, r: 5, done: false }
const lift = (id: string, sets: SetRow[], more: Partial<Entry> = {}): Entry => ({
  id,
  target: { mode: 'reps', sets: sets.filter(s => s.phase !== 'warmup').length, reps: 5 },
  sets: structuredClone(sets),
  ...more
})
const walk = (more = {}): Entry => ({
  id: WALK,
  target: { mode: 'cardio', sets: 1, min: 10, speed: 5, ...more },
  sets: [{ min: 10, speed: 5, done: false }]
})

let roots: Root[] = []
let screen: HTMLElement
const A = () => useStore.getState().S.active
const rows = (idx: number): SetRow[] => A()?.entries[idx]?.sets ?? []
const timer = () => useUI.getState().timer

function mount(node: ReactNode): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => root.render(node))
  roots.push(root)
  return host
}
function open(entries: Entry[], more: Partial<State> = {}) {
  const S: State = { ...structuredClone(DEF), effort: 'rir', restSec: 90, compoundRestSec: 180, ...more }
  S.active = { id: 'w', d: '2026-12-22', start: Date.now(), name: 'Push', cur: 0, entries }
  useStore.setState({ S, user: null })
  screen = mount(
    <MemoryRouter>
      <Workout />
      <RestTimer inWorkout />
    </MemoryRouter>
  )
}
const tick = (idx: number, i: number) => {
  act(() => void vi.advanceTimersByTime(1000))
  act(() => screen.querySelectorAll('.wl-unit')[idx]?.querySelectorAll<HTMLElement>('button.chk')[i]?.click())
}
const sheet = (): HTMLElement => {
  const top = useUI.getState().sheets.at(-1)
  return mount(top?.render(() => useUI.getState().closeSheet(top.id)))
}
const effort = (scope: ParentNode = screen) => [...scope.querySelectorAll<HTMLButtonElement>('.effrow button')]
const lit = (scope?: ParentNode) =>
  effort(scope)
    .filter(b => b.getAttribute('aria-pressed') === 'true')
    .map(b => b.textContent)
const rate = (label: string, scope?: ParentNode) =>
  act(() =>
    effort(scope)
      .find(b => b.textContent === label)
      ?.click()
  )

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 22, 12) })
  localStorage.clear()
  useUI.setState({ sheets: [], toastMsg: '', toastAction: null, timer: null, work: null, countIn: null })
})
afterEach(() => {
  for (const r of roots.splice(0)) act(() => r.unmount())
  document.body.innerHTML = ''
  document.body.className = ''
  useUI.getState().stopRest()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('warm-ups you went past', () => {
  it('step back with the first work set, and return when it is unticked', () => {
    open([lift(BENCH, [warm, warm, work, work]), lift(CURL, [work])])
    expect(screen.querySelectorAll('.passed')).toHaveLength(0)
    tick(0, 2)
    expect(screen.querySelectorAll('.passed')).toHaveLength(2)
    expect(screen.textContent).toContain('Warm-up · skipped')
    expect(nextSetAfter(A(), 0)).toMatchObject({ idx: 0, i: 3 })
    tick(0, 2)
    expect(screen.querySelectorAll('.passed')).toHaveLength(0)
    expect(screen.textContent).not.toContain('Warm-up · skipped')
  })

  it('do not keep the exercise, or the workout, from being done', () => {
    open([lift(BENCH, [warm, work]), lift(CURL, [warm, work])])
    tick(0, 1)
    expect(A()?.cur).toBe(1)
    tick(1, 1)
    expect(sheet().textContent).toContain("That's the whole workout!")
    act(() => finishWorkoutSheet())
    const ask = sheet()
    expect(ask.textContent).toContain('Finish workout?')
    expect(ask.textContent).not.toMatch(/unchecked/i)
  })
})

describe('the effort of the set just done', () => {
  const LABELS = ['0', '1', '2', '3', '4+']

  it('is one tap above the rest, can be corrected and taken back', () => {
    open([lift(BENCH, [work, work])])
    tick(0, 0)
    expect(effort().map(b => b.textContent)).toEqual(LABELS)
    expect(lit()).toEqual([])
    expect(rows(0)[0]).not.toHaveProperty('rir')
    rate('2')
    expect(rows(0)[0]?.rir).toBe(2)
    rate('4+')
    expect(rows(0)[0]?.rir).toBe(4)
    expect(lit()).toEqual(['4+'])
    rate('4+')
    expect(rows(0)[0]).not.toHaveProperty('rir')
    expect(timer()).toMatchObject({ forIdx: 0, forSet: 0 })
  })

  it('stays on the profile’s scale', () => {
    open([lift(BENCH, [work, work])], { effort: 'rpe' })
    tick(0, 0)
    expect(effort().map(b => b.textContent)).toEqual(['10', '9', '8', '7', '≤6'])
    rate('8')
    expect(rows(0)[0]?.rpe).toBe(8)
  })

  it('stays when the rest is over, so nothing moves', () => {
    open([lift(BENCH, [work, work])])
    tick(0, 0)
    act(() => vi.advanceTimersByTime(181_000))
    expect(timer()?.ready).toBe(true)
    expect(effort()).toHaveLength(5)
    expect(document.body.classList.contains('rating')).toBe(true)
  })

  it('gives a per-side set the same on both sides', () => {
    const side = { w: 20, r: 5, done: true }
    open([lift(BENCH, [{ ...work, done: true, at: 1, sides: { L: side, R: side } }, work])])
    act(() => useUI.getState().startRest(90, 0, { forSet: 0 }))
    rate('1')
    expect([rows(0)[0]?.sides?.L.rir, rows(0)[0]?.sides?.R.rir]).toEqual([1, 1])
  })

  it('is not asked for a warm-up, cardio, or with effort off', () => {
    open([lift(BENCH, [warm, work, work]), walk({ nextRestSec: 60 }), lift(CURL, [work])])
    tick(0, 0)
    expect(timer()).toBeTruthy()
    expect(effort()).toHaveLength(0)
    tick(0, 1)
    expect(effort()).toHaveLength(5)
    act(() => useStore.getState().update(s => void (s.effort = 'none')))
    expect(effort()).toHaveLength(0)
    act(() => useStore.getState().update(s => void (s.effort = 'rir')))
    tick(0, 2)
    tick(1, 0)
    expect(timer()).toMatchObject({ forIdx: 1, forSet: 0 })
    expect(effort()).toHaveLength(0)
  })

  it('never lands on another set when the rows moved', () => {
    open([lift(BENCH, [work, work, work])])
    tick(0, 0)
    tick(0, 1)
    act(() => useUI.setState(s => ({ timer: s.timer && { ...s.timer, forSet: 0 } })))
    expect(effort()).toHaveLength(0)
  })

  it('of the workout’s last set is asked on the sheet that ends it', () => {
    open([lift(BENCH, [work])])
    tick(0, 0)
    expect(timer()).toBe(null)
    const end = sheet()
    expect(effort(end).map(b => b.textContent)).toEqual(LABELS)
    rate('1', end)
    expect(rows(0)[0]?.rir).toBe(1)
  })
})

describe('a walk before the lifts', () => {
  it('starts no rest, and has no effort to aim for', () => {
    const plan = { kind: 'programme', why: ['Week {0} of {1}', 3, 6], prog: { rpe: 8 } } as Entry['plan']
    open(
      [
        { ...walk(), plan },
        { ...lift(BENCH, [work, work]), plan }
      ],
      { nextRestSec: 120 }
    )
    expect(screen.querySelectorAll('.wl-unit')[0]?.textContent).toContain('Week 3 of 6')
    expect(screen.querySelectorAll('.wl-unit')[0]?.textContent).not.toContain('aim for')
    tick(0, 0)
    expect(rows(0)[0]?.done).toBe(true)
    expect(timer()).toBe(null)
    expect(A()?.cur).toBe(1)
    expect(screen.querySelectorAll('.wl-unit')[1]?.textContent).toContain('aim for RIR 2')
  })

  it('rests when that was set for it', () => {
    open([walk({ nextRestSec: 45 }), lift(BENCH, [work])])
    tick(0, 0)
    expect(timer()?.total).toBe(45)
  })
})
