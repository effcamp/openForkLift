// @vitest-environment happy-dom
// A past workout's detail sheet. Discord (rubik_97): drop-set weights were counted in the volume
// but never listed, and supersets were not shown at all. Discord 'Improvement ideas': an exercise
// opens its own history from here, and the workout can be copied as text.
import React, { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot } from 'react-dom/client'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { workoutDetailSheet } from '../sheets.tsx'
import { EXDB } from '@forklift/core/exercises-data'
import { workoutOption } from '../lib/workout-options.test-util.js'

const lifts = EXDB.filter(e => e.bp !== 'cardio' && e.eq === 'barbell').slice(0, 3).map(e => e.id)
const clone = v => JSON.parse(JSON.stringify(v))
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

const workout = (entries, extra = {}) => ({
  id: 'w1', d: '2026-09-15', start: new Date(2026, 8, 15, 17).getTime(), end: new Date(2026, 8, 15, 18).getTime(), name: 'Push',
  vol: 0, prs: [], routineIds: [], entries, ...extra,
})
const done = (w, r, more = {}) => ({ w, r, done: true, ...more })

let toast
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  toast = vi.fn()
  useUI.setState({ sheets: [], toast })
  const S = clone(DEF)
  Object.assign(S, { unit: 'kg', routines: [], workouts: [], active: null })
  useStore.setState({ S, user: null })
  document.body.innerHTML = ''
})
afterEach(() => {
  act(() => { mounted.splice(0).forEach(root => root.unmount()) })
  vi.unstubAllGlobals()
})

describe('workout detail', () => {
  it('lists a drop-set\'s drops and a rest-pause set\'s bursts', () => {
    workoutDetailSheet(workout([
      { id: lifts[0], target: { mode: 'reps' }, sets: [done(100, 8, { type: 'dropset', drops: [{ w: 80, r: 6 }, { w: 60, r: 5 }] })] },
      { id: lifts[1], target: { mode: 'reps' }, sets: [done(60, 16, { type: 'restpause', clusters: [{ r: 4, restSec: 15 }, { r: 2, restSec: 15 }] })] },
    ]))
    const rows = [...mountTopSheet().querySelectorAll('.wd-ex .ss')].map(el => el.textContent)
    expect(rows).toEqual(['100×8 ↘ 80×6 ↘ 60×5', '60×10+4+2'])
  })

  it('gives each set a line with its heart rate beside it, and reads equal sides once (#393)', () => {
    const side = (w, r, more) => ({ w, r, done: true, ...more })
    const sides = (L, R, hr) => ({ w: 25, r: L.r + R.r, done: true, hr, sides: { L, R } })
    workoutDetailSheet(workout([
      { id: lifts[0], target: { mode: 'reps', side: true }, sets: [
        sides(side(25, 15, { rpe: 9.5 }), side(25, 15, { rpe: 9.5 }), { avg: 124, max: 125 }),
        sides(side(25, 15), side(25, 12)),
      ] },
      { id: lifts[1], target: { mode: 'reps' }, sets: [done(60, 8), done(60, 8)] },
    ]))
    const host = mountTopSheet()
    const lines = [...host.querySelectorAll('.wd-line')].map(el => [...el.children].map(x => x.textContent))
    expect(lines).toEqual([['L+R 25×15 (RPE 9.5)', '♥ 124/125'], ['L 25×15 · R\u00a025×12']])
    expect(host.querySelector('.wd-hr').getAttribute('aria-label')).toBe('Heart rate: 124 on average, 125 at most')
    expect(host.textContent).toContain('average/highest during each set')
    expect(host.querySelectorAll('.wd-ex .ss')[1].textContent).toBe('60×8  ·  60×8')
  })

  it('keeps a superset together under one label, in a flat and in a combined workout', () => {
    const entries = [
      { id: lifts[0], sg: 'sg1', target: { mode: 'reps' }, sets: [done(40, 10)] },
      { id: lifts[1], sg: 'sg1', target: { mode: 'reps' }, sets: [done(20, 12)] },
      { id: lifts[2], target: { mode: 'reps' }, sets: [done(60, 5)] },
    ]
    workoutDetailSheet(workout(entries))
    let host = mountTopSheet()
    let groups = host.querySelectorAll('.wd-ss')
    expect(groups).toHaveLength(1)
    expect(groups[0].querySelector('.ss-label').textContent).toBe('Superset')
    expect(groups[0].querySelectorAll('.wd-ex')).toHaveLength(2)
    expect(host.querySelectorAll('.wd-ex')).toHaveLength(3)

    useUI.setState({ sheets: [] })
    const combined = entries.map((e, i) => ({ ...e, rid: i < 2 ? 'A' : 'B' }))
    workoutDetailSheet(workout(combined, { routineIds: ['A', 'B'] }))
    host = mountTopSheet()
    expect(host.textContent).toContain('Freestyle')           // routines since deleted
    expect(host.querySelectorAll('.wd-ss .wd-ex')).toHaveLength(2)
  })

  it('shows an unpaired exercise without a superset label', () => {
    workoutDetailSheet(workout([
      { id: lifts[0], sg: 'sg1', target: { mode: 'reps' }, sets: [done(40, 10)] },
      { id: lifts[1], target: { mode: 'reps' }, sets: [done(20, 12)] },
    ]))
    expect(mountTopSheet().querySelector('.wd-ss')).toBeNull()
  })

  it('opens the exercise\'s history from its row', () => {
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(60, 5)] }])
    useStore.setState(s => ({ S: { ...s.S, workouts: [w] } }))
    workoutDetailSheet(w)
    const row = mountTopSheet().querySelector('.wd-ex')
    // the row is no button (it holds the picture's own button): its text is, stretched over it
    expect(row.getAttribute('role')).toBeNull()
    act(() => { row.querySelector('.tap-main').click() })
    expect(useUI.getState().sheets).toHaveLength(2)
    const history = mountTopSheet()
    expect(history.textContent).toContain('Exercise history')
    expect(history.textContent).toContain('60×5')
  })

  it('opens the exercise\'s description from its thumbnail, not the history (#805)', () => {
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(60, 5)] }])
    useStore.setState(s => ({ S: { ...s.S, workouts: [w] } }))
    workoutDetailSheet(w)
    const thumb = mountTopSheet().querySelector('.wd-ex .wd-thumb')
    expect(thumb.tagName).toBe('BUTTON')
    act(() => { thumb.click() })
    expect(useUI.getState().sheets).toHaveLength(2)
    const detail = mountTopSheet()
    expect(detail.querySelector('.exdetail-name')).not.toBeNull()
    expect(detail.textContent).not.toContain('Exercise history')
  })

  it('copies the workout as text, with the note as it stands in the box', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(60, 5, { phase: 'warmup' }), done(80, 5)] }])
    useStore.setState(s => ({ S: { ...s.S, workouts: [w] } }))
    workoutDetailSheet(w)
    const host = mountTopSheet()
    const note = host.querySelector('textarea')
    act(() => {
      Object.getOwnPropertyDescriptor(note.constructor.prototype, 'value').set.call(note, 'Good day')
      note.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const option = workoutOption(host, 'Copy as text')
    await act(async () => { option.click() })
    expect(writeText).toHaveBeenCalledTimes(1)
    const text = writeText.mock.calls[0][0]
    expect(text.split('\n')[0]).toMatch(/^Push · /)
    expect(text).toContain('\n80 kg × 5\n')
    expect(text).not.toContain('60×5')
    expect(text.endsWith('\n\nGood day')).toBe(true)
    expect(toast).toHaveBeenCalledWith('Copied')
  })

  // One rule for both: a superset paired across two routines of a combined session is shown apart
  // in the sheet, each under its own routine, and the copied text does not call it a superset.
  it('groups a combined session\'s supersets the same way in the sheet and in the copied text', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const w = workout([
      { id: lifts[0], rid: 'A', sg: 'x', target: { mode: 'reps' }, sets: [done(40, 10)] },
      { id: lifts[1], rid: 'B', sg: 'x', target: { mode: 'reps' }, sets: [done(20, 12)] },
      { id: lifts[2], rid: 'B', target: { mode: 'reps' }, sets: [done(60, 5)] },
    ], { routineIds: ['A', 'B'] })
    useStore.setState(s => ({ S: { ...s.S, workouts: [w] } }))
    workoutDetailSheet(w)
    const host = mountTopSheet()
    expect(host.querySelector('.wd-ss')).toBeNull()
    expect(host.querySelectorAll('.wd-ex')).toHaveLength(3)
    const option = workoutOption(host, 'Copy as text')
    await act(async () => { option.click() })
    expect(writeText.mock.calls[0][0]).not.toContain('Superset')
  })

  it('says so when the clipboard refuses', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: () => Promise.reject(new Error('denied')) } })
    document.execCommand = () => false
    workoutDetailSheet(workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(60, 5)] }]))
    const host = mountTopSheet()
    const option = workoutOption(host, 'Copy as text')
    await act(async () => { option.click() })
    expect(toast).toHaveBeenCalledWith('Could not copy')
    delete document.execCommand
  })
})

describe('workout detail: time per exercise', () => {
  const T0 = workout([]).start   // the fixture's own clock, so the ticks fall inside it in any time zone
  const at = min => T0 + min * 60000
  it('shows how long each exercise took, from its ticks', () => {
    workoutDetailSheet(workout([
      { id: lifts[0], target: { mode: 'reps' }, sets: [done(100, 5, { at: at(4) }), done(100, 5, { at: at(8) })] },
      { id: lifts[1], target: { mode: 'reps' }, sets: [done(60, 8, { at: at(20) })] },
    ]))
    const lines = [...mountTopSheet().querySelectorAll('.wd-ex .grow')].map(el => el.textContent)
    expect(lines[0]).toContain('8 min')
    expect(lines[1]).toContain('12 min')
  })

  it('shows none for a workout without tick times', () => {
    workoutDetailSheet(workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(100, 5)] }]))
    expect(mountTopSheet().querySelector('.wd-ex .grow').textContent).not.toContain('min')
  })
})

// #323: what can be done to the workout is behind one ⋯ at the top of the sheet, always in sight,
// and nothing of it stands at the foot of a sheet that is taller than the screen.
describe('workout detail: the actions behind ⋯ at the top', () => {
  const ACTIONS = ['Edit workout', 'Repeat today', 'Change date & time', 'Change duration', 'Save as routine', 'Copy as text', 'Save as PDF', 'Delete workout']
  const open = (active = null) => {
    const w = workout([{ id: lifts[0], target: { mode: 'reps' }, sets: [done(80, 5)] }])
    useStore.setState(s => ({ S: { ...s.S, workouts: [w], active } }))
    workoutDetailSheet(w)
    const host = mountTopSheet()
    return { host, more: host.querySelector('button[aria-label="Workout options"]') }
  }

  it('shows the workout and its note, and none of the actions until ⋯ is tapped', () => {
    const { host, more } = open()
    expect(more.closest('.wd-top').querySelector('h3')).toBeTruthy()
    expect(host.querySelector('[data-tour="wd-note"]')).toBeTruthy()
    for (const label of ACTIONS) expect(host.textContent, label).not.toContain(label)
  })

  it('opens them as a popover at ⋯, Edit first and Delete last', () => {
    const { more } = open()
    act(() => more.click())
    const top = useUI.getState().sheets.at(-1)
    expect(top.kind).toBe('popover')
    expect(top.anchor === more).toBe(true)
    const menu = mountTopSheet()
    expect([...menu.querySelectorAll('.menu-item .tt')].map(e => e.textContent)).toEqual(ACTIONS)
    expect(menu.querySelector('.menu-item.danger .tt').textContent).toBe('Delete workout')
  })

  it('says why Edit and Repeat are off while another workout runs', () => {
    const { more } = open({ id: 'x', d: '2026-12-16', start: 1, entries: [] })
    act(() => more.click())
    const off = [...mountTopSheet().querySelectorAll('.menu-item.disabled')].map(e => e.textContent)
    expect(off).toEqual(['Edit workoutFinish the current workout first.', 'Repeat todayFinish the current workout first.'])
  })
})
