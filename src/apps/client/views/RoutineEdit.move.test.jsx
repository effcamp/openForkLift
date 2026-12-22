// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RoutineEdit from './RoutineEdit.tsx'
import { DEF, useStore } from '../store/useStore.ts'
import { registerCustom } from '@forklift/core/exercises'
import { savedCopy } from '../test/utils/saved.ts'

const cssSource = readFileSync(resolve(process.cwd(), 'index.css'), 'utf8')

const mocks = vi.hoisted(() => ({ exConfigSheet: vi.fn() }))
vi.mock('../lib/api.ts', () => ({ api: vi.fn(() => Promise.resolve({})) }))
vi.mock('../sheets.tsx', () => ({
  glyphPicker: vi.fn(), exercisePicker: vi.fn(), exConfigSheet: mocks.exConfigSheet, confirmSheet: vi.fn()
}))
vi.mock('../components/Media.tsx', () => ({ Thumb: () => null }))
vi.mock('../components/BodyMap.tsx', () => ({ default: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const clone = value => JSON.parse(JSON.stringify(value))
const custom = id => ({ id, n: id, bp: 'chest', eq: 'body weight', tg: 'chest', custom: true })
const entry = (id, setup, sg) => ({
  id, sets: 3, reps: 5, weight: setup, note: `setup-${setup}`,
  ...(sg ? { sg } : {})
})

let root
let container

function setRoutine(ex) {
  const S = clone(DEF)
  S.routines = [{ id: 'r1', name: 'Move test', emoji: 'dumbbell', ex }]
  S.customEx = ['c1', 'c2', 'c3', 'c4'].map(custom)
  registerCustom(S.customEx)   // setState skips what a save does; without it the rows have names only after a test that saved
  useStore.setState({ S, user: null })
}

function renderRoutine() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(
    <MemoryRouter initialEntries={['/routine/r1']}>
      <Routes><Route path="/routine/:id" element={<RoutineEdit />} /></Routes>
    </MemoryRouter>
  ))
}

function itemFor(name) {
  return [...container.querySelectorAll('.item')].find(item => item.textContent.includes(name))
}

// The name a screen reader hears carries the exercise ("Move Squat up", P4), so the row's two
// buttons are found by their place in the rail and the name is checked where it matters.
function moveButton(name, direction) {
  return itemFor(name).querySelector(/up|oben/i.test(direction) ? 'button.re-up' : 'button.re-down')
}

function pointerActivateArea(button) {
  // Model browser hit-testing: pointer-events:none removes the disabled button
  // from the target chain, exposing the clickable routine row underneath.
  const disabledRule = cssSource.match(/\.iconbtn:disabled\s*\{[^}]*\}/)?.[0] || ''
  const target = /pointer-events\s*:\s*none/.test(disabledRule)
    ? button.closest('.item')
    : button
  act(() => {
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    if (!(target instanceof HTMLButtonElement && target.disabled)) {
      target.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    }
  })
}

beforeEach(() => {
  localStorage.clear()
  mocks.exConfigSheet.mockClear()
  root = null
  container = null
})

afterEach(() => {
  if (root) act(() => root.unmount())
  if (container) container.remove()
})

describe('routine move controls', () => {
  // #377: the arrows on a superset row move that one exercise, not the whole superset.
  it('moves a superset member inside its superset and persists complete occurrences', async () => {
    setRoutine([
      entry('c1', 10, 'g'),
      entry('c2', 20, 'g'),
      entry('c3', 30, 'g'),
      entry('c4', 40)
    ])
    renderRoutine()

    act(() => moveButton('setup-10', 'Move down').click())

    const moved = useStore.getState().S.routines[0].ex
    expect(moved).toEqual([
      entry('c2', 20, 'g'),
      entry('c1', 10, 'g'),
      entry('c3', 30, 'g'),
      entry('c4', 40)
    ])
    await Promise.resolve() // saved once what runs is through
    expect(savedCopy().routines[0].ex).toEqual(moved)
  })

  it('takes the last member out of its superset, where it stands, and the next press moves it on', () => {
    setRoutine([
      entry('c1', 10, 'g'),
      entry('c2', 20, 'g'),
      entry('c3', 30, 'g'),
      entry('c4', 40)
    ])
    renderRoutine()
    expect(moveButton('setup-30', 'Move down').title).toBe('Move out of the superset')
    expect(moveButton('setup-20', 'Move down').title).toBe('Move down')

    act(() => moveButton('setup-30', 'Move down').click())
    expect(useStore.getState().S.routines[0].ex).toEqual([
      entry('c1', 10, 'g'),
      entry('c2', 20, 'g'),
      entry('c3', 30),
      entry('c4', 40)
    ])

    act(() => moveButton('setup-30', 'Move down').click())
    expect(useStore.getState().S.routines[0].ex).toEqual([
      entry('c1', 10, 'g'),
      entry('c2', 20, 'g'),
      entry('c4', 40),
      entry('c3', 30)
    ])
  })

  it('a superset member on the first row can still leave upward; a superset of two dissolves', () => {
    setRoutine([
      entry('c1', 10, 'g'),
      entry('c2', 20, 'g'),
      entry('c3', 30)
    ])
    renderRoutine()
    const up = moveButton('setup-10', 'Move up')
    expect(up.disabled).toBe(false)
    expect(up.title).toBe('Move out of the superset')

    act(() => up.click())
    expect(useStore.getState().S.routines[0].ex).toEqual([
      entry('c1', 10),
      entry('c2', 20),
      entry('c3', 30)
    ])
    expect(moveButton('setup-10', 'Move up').disabled).toBe(true)
  })

  it('a single exercise jumps a whole superset and does not join it', () => {
    setRoutine([
      entry('c3', 30),
      entry('c1', 10, 'g'),
      entry('c2', 20, 'g')
    ])
    renderRoutine()

    act(() => moveButton('setup-30', 'Move down').click())
    expect(useStore.getState().S.routines[0].ex).toEqual([
      entry('c1', 10, 'g'),
      entry('c2', 20, 'g'),
      entry('c3', 30)
    ])
  })

  it('moves the selected duplicate occurrence without aliasing its configuration', () => {
    setRoutine([
      entry('c1', 10),
      entry('c2', 20),
      entry('c1', 30)
    ])
    renderRoutine()

    act(() => moveButton('setup-30', 'Move up').click())

    expect(useStore.getState().S.routines[0].ex).toEqual([
      entry('c1', 10),
      entry('c1', 30),
      entry('c2', 20)
    ])
  })

  it('moves a standalone occurrence down with every configuration field intact', () => {
    const selected = {
      ...entry('c1', 10),
      mode: 'reps', prog: 'double', repsMin: 4, repsMax: 12,
      side: true, warmupSets: 2,
      intensifier: { type: 'restpause', pauseSec: 20 }
    }
    setRoutine([selected, entry('c2', 20), entry('c3', 30)])
    renderRoutine()

    act(() => moveButton('setup-10', 'Move down').click())

    expect(useStore.getState().S.routines[0].ex).toEqual([
      entry('c2', 20), selected, entry('c3', 30)
    ])
  })

  it('disables unit-boundary directions without cleaning or persisting state', async () => {
    setRoutine([
      entry('c1', 10, 'orphan'),
      entry('c2', 20)
    ])
    renderRoutine()
    const before = useStore.getState().S

    expect(moveButton('c1', 'Move up').disabled).toBe(true)
    expect(moveButton('c2', 'Move down').disabled).toBe(true)
    act(() => moveButton('c1', 'Move up').click())

    expect(useStore.getState().S).toBe(before)
    expect(useStore.getState().S.routines[0].ex[0].sg).toBe('orphan')
    await Promise.resolve()
    expect(savedCopy()).toBeNull()
  })

  it('keeps pointer activation in both disabled boundary areas isolated from the routine row', async () => {
    setRoutine([
      entry('c1', 10, 'orphan'),
      entry('c2', 20)
    ])
    renderRoutine()
    const before = useStore.getState().S
    const firstUp = moveButton('c1', 'Move up')
    const lastDown = moveButton('c2', 'Move down')

    expect(firstUp.disabled).toBe(true)
    expect(lastDown.disabled).toBe(true)
    pointerActivateArea(firstUp)
    pointerActivateArea(lastDown)

    expect(mocks.exConfigSheet).not.toHaveBeenCalled()
    expect(useStore.getState().S).toBe(before)
    expect(useStore.getState().S.routines[0].ex[0].sg).toBe('orphan')
    await Promise.resolve()
    expect(savedCopy()).toBeNull()
  })

  it('uses accessible names and titles, retains button focus, and does not open config', () => {
    setRoutine([entry('c1', 10), entry('c2', 20)])
    renderRoutine()
    const button = moveButton('c2', 'Move up')

    expect(button.title).toBe('Move up')
    // Each row's button says which exercise it moves.
    expect(button.getAttribute('aria-label')).toMatch(/^Move c2 up$/i)
    expect(moveButton('c1', 'Move down').getAttribute('aria-label')).toMatch(/^Move c1 down$/i)
    button.focus()
    act(() => button.click())

    expect(document.activeElement?.tagName).toBe('BUTTON')
    expect(mocks.exConfigSheet).not.toHaveBeenCalled()
  })

})
