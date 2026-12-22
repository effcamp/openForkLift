// @vitest-environment happy-dom
// Bug bash 2026-12-22: a note typed on a sheet was gone when the sheet was closed without Save (Back, a tap
// above it). All four note sheets keep it now, as the live workout's Exercise settings do (#1079).
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dayNoteOf, withDayNote } from '@forklift/core/day-notes'
import { EXDB } from '@forklift/core/exercises'
import { setNoteOf } from '@forklift/core/set-notes'
import { dayNoteSheet, exerciseNoteSheet, sessionNoteSheet, setNoteSheet } from '../sheets.tsx'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'

const ID = EXDB[0].id
const DAY = '2026-09-14'
const S = () => useStore.getState().S
const roots = []

function open(show) {
  show()
  const sheet = useUI.getState().sheets.at(-1)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  roots.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
  // Closed in the store, then unmounted: what Back, a swipe and the backdrop all come down to.
  const dismiss = () => act(() => { useUI.getState().closeSheet(sheet.id); root.unmount() })
  return { host, dismiss }
}
const type = (host, value, nth = 0) => act(() => {
  const el = host.querySelectorAll('textarea')[nth]
  Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
})
const button = (host, label) => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === label)

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  document.body.innerHTML = ''
  useUI.setState({ sheets: [], toasts: [] })
  const st = JSON.parse(JSON.stringify(DEF))
  st.active = {
    id: 'w', d: DAY, start: Date.now(), routineId: null, name: 'Push', bw: null, cur: 0,
    entries: [{ id: ID, target: { mode: 'reps', sets: 1, reps: 5 }, sets: [{ w: 40, r: 5, done: true }] }],
  }
  useStore.setState({ S: st, user: null })
})
afterEach(() => { act(() => { roots.splice(0).forEach(r => { r.unmount() }) }) })

const SHEETS = {
  workout: [sessionNoteSheet, () => S().active?.note, note => { S().active.note = note }],
  set: [() => setNoteSheet(0, 0), () => setNoteOf(S().active?.entries[0].sets[0]) || undefined, note => { S().active.entries[0].sets[0].note = note }],
  exercise: [() => exerciseNoteSheet(0), () => S().active?.entries[0].note, note => { S().active.entries[0].note = note }],
  day: [() => dayNoteSheet(DAY), () => dayNoteOf(S(), DAY)?.text, note => { S().dayNotes = withDayNote({}, DAY, { text: note }, 5) }],
}

describe.each(Object.entries(SHEETS))('the %s note', (_name, [show, read, put]) => {
  it('is kept when its sheet is closed without Save', () => {
    const { host, dismiss } = open(show)
    type(host, ' Bar felt heavy ')
    dismiss()
    expect(read()).toBe('Bar felt heavy')
  })

  it('is removed when it was emptied', () => {
    put('Old words')
    const { host, dismiss } = open(show)
    type(host, '')
    dismiss()
    expect(read()).toBeUndefined()
  })

  it('saves nothing when nothing was typed', () => {
    put('Old words')
    const before = S()
    open(show).dismiss()
    expect(S()).toBe(before)
  })
})

it('Remove note stays removed, whatever was typed before it', () => {
  SHEETS.day[2]('Old words')
  const { host, dismiss } = open(SHEETS.day[0])
  type(host, 'New words')
  act(() => button(host, 'Remove note').click())
  dismiss()
  expect(SHEETS.day[1]()).toBeUndefined()
})

it('an exercise’s standing note is kept too, also when the workout ended under the sheet', () => {
  const { host, dismiss } = open(() => exerciseNoteSheet(0))
  type(host, 'Seat 4', 1)
  act(() => useStore.setState({ S: { ...S(), active: null } }))
  dismiss()
  expect(S().exNotes[ID]).toBe('Seat 4')
})
