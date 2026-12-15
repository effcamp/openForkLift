// @vitest-environment happy-dom
// Another warm-up is one tap until the work sets begin (#164).
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.tsx'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'

vi.mock('../lib/sound.ts', () => ({
  prepareAudio: vi.fn<() => void>(),
  beep: vi.fn<() => void>(),
  vibrate: vi.fn<() => void>(),
  alertBuzz: vi.fn<() => void>(),
  unlock: vi.fn<() => void>()
}))
vi.mock('../lib/api.ts', () => ({ api: vi.fn<() => Promise<object>>(() => Promise.resolve({})) }))

import type { Root } from 'react-dom/client'
import type { ExCfg, SetRow, State } from '../types/model.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let root: Root
let container: HTMLDivElement

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

const show = (sets: SetRow[], target: Partial<ExCfg> = {}) => {
  const S: State = structuredClone(DEF)
  S.active = {
    id: 'a',
    d: '2026-12-15',
    start: Date.now(),
    routineId: null,
    name: 'Test',
    bw: null,
    cur: 0,
    entries: [{ id: '0025', target: { sets: 2, reps: 5, weight: 100, mode: 'reps', ...target }, sets }]
  } as unknown as State['active']
  useStore.setState({ S, user: null })
  act(() =>
    root.render(
      <MemoryRouter>
        <Workout />
      </MemoryRouter>
    )
  )
}
const button = () =>
  [...container.querySelectorAll<HTMLButtonElement>('button.wk-add')].find(b => b.textContent === 'Add warm-up set')
const rows = () => useStore.getState().S.active?.entries[0]?.sets ?? []

describe('Add warm-up set', () => {
  it('adds one before the work sets with one tap', () => {
    show([
      { w: 100, r: 5, done: false },
      { w: 100, r: 5, done: false }
    ])
    act(() => button()?.click())
    expect(rows().map(s => s.phase === 'warmup')).toEqual([true, false, false])
    act(() => button()?.click())
    expect(rows()).toHaveLength(4)
  })
  it('is gone once a work set is done, not after a warm-up', () => {
    show([
      { w: 50, r: 5, done: true, phase: 'warmup', warmup: true },
      { w: 100, r: 5, done: false }
    ])
    expect(button()).toBeTruthy()
    show([
      { w: 100, r: 5, done: true },
      { w: 100, r: 5, done: false }
    ])
    expect(button()).toBeUndefined()
  })
})
