// @vitest-environment happy-dom
// Plan → Schedule: fixed week or rotation is one entry of the ⋯ menu (#367; the same switch and
// keys as Settings, core/rotation.ts chooseRotation / chooseFixedWeek). Fixed week shows
// the weekdays; Rotation shows the loop (a ⋯ menu to add, edit and start over),
// with the weekdays that still hold a routine beside it. An externally written queue is read-only
// until adopted, and a malformed one offers recovery.
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => {
  const state = { S: null, nav: null }
  state.snapshot = () => ({
    S: state.S,
    update: mut => { const next = structuredClone(state.S); mut(next); state.S = next },
    config: {}, user: null, coachLocal: { mode: 'off' },
  })
  return state
})
vi.mock('../store/gym-records.ts', () => import('../test/utils/gym-records.ts'))
vi.mock('../store/useStore.ts', () => {
  const useStore = selector => selector ? selector(mocks.snapshot()) : mocks.snapshot()
  useStore.getState = mocks.snapshot
  return { useStore }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.nav }))
vi.mock('../sheets.tsx', () => ({
  dayAssignSheet: vi.fn(), dayOverrideSheet: vi.fn(), menuSheet: vi.fn(), menuPopover: vi.fn(), confirmSheet: vi.fn(),
}))
vi.mock('../lib/mobile.ts', () => ({ MOBILE: false }))
vi.mock('../lib/demo.ts', () => ({ DEMO: false }))
vi.mock('../lib/coach.js', () => ({ coachAvailable: () => false }))

import Plan from './Plan.tsx'
import { dayOverrideSheet, menuSheet, menuPopover, confirmSheet } from '../sheets.tsx'
import { todayISO, isoOf, fmtDate } from '@forklift/core/format'
import { addDays } from '@forklift/core/time'

const routines = [
  { id: 'a', name: 'A', emoji: null, ex: [{ id: '0025' }] },
  { id: 'b', name: 'B', emoji: null, ex: [{ id: '0025' }] },
  { id: 'c', name: 'C', emoji: null, ex: [{ id: '0025' }] },
]
const live = (over = {}) => ({ ids: ['a', 'b'], since: Date.now() - 86400000, startsOn: todayISO(), label: 'My split', ...over })
const saved = { id: 'r1', sequence: ['a', 'b'], label: 'My split' }
const baseS = over => ({ routines, week: { 1: ['c'] }, dayPlan: {}, workouts: [], queue: null, rotation: null, scheduleMode: null, ...over })

let host, root
beforeEach(() => {
  localStorage.removeItem('gym_plan_view')
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host)
  menuSheet.mockClear(); menuPopover.mockClear(); confirmSheet.mockClear(); mocks.nav = vi.fn()
})
afterEach(() => { act(() => root.unmount()); host.remove() })

// the mocked store is not reactive: re-mount to see a write render
const mount = over => { mocks.S = baseS(over); act(() => root.render(<Plan />)) }
const remount = () => act(() => root.render(<Plan key={Math.random()} />))
const rows = () => [...host.querySelectorAll('.rotation-row')]
const names = () => rows().map(r => r.querySelector('.tt').textContent)
const click = el => { act(() => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })) }) }
const byLabel = label => [...host.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label || b.textContent.trim() === label)
const liftMenu = () => { click(byLabel('Lift options')); return menuPopover.mock.calls.at(-1)[2].filter(Boolean) }
const loopMenu = () => { click(byLabel('Loop options')); return menuPopover.mock.calls.at(-1)[2] }
const pickLoop = label => act(() => { loopMenu().find(i => i.label === label).onClick() })
const editLoop = () => click(byLabel('Edit the loop'))
const SWITCH = { 'Fixed week': 'Switch to a fixed week', Rotation: 'Switch to a rotation' }
const modeItem = label => liftMenu().find(i => i.label === SWITCH[label])
const pickMode = label => act(() => { modeItem(label).onClick() })
// the menu offers the other one
const selectedMode = () => modeItem('Rotation') ? 'Fixed week' : modeItem('Fixed week') ? 'Rotation' : null
const headings = () => [...host.querySelectorAll('h4.sec')].map(h => h.firstChild.textContent)
const subtitle = () => host.querySelector('.hdr .sub').textContent

describe('Plan — fixed week or rotation', () => {
  it('nothing saved: Fixed Week with the weekdays, and no rotation buttons of its own', () => {
    mount()
    expect(selectedMode()).toBe('Fixed week')
    expect(headings()).toContain('This week')
    expect(subtitle()).toBe('Your weekly routine')
    expect(rows()).toEqual([])
    // no control on the page itself: the menu is the one way in and out
    expect(host.querySelectorAll('.seg').length).toBe(1)   // Schedule | Routines | Exercises
    expect(byLabel('Build a rotation instead')).toBeUndefined()
    expect(byLabel('Cancel')).toBeUndefined()
  })

  it('Rotation with nothing saved holds the choice and shows an empty loop instead of the week', () => {
    mount()
    pickMode('Rotation')
    expect(mocks.S.scheduleMode).toBe('rotation')
    expect(mocks.S.queue).toBe(null)
    remount()
    expect(selectedMode()).toBe('Rotation')
    expect(headings()).toContain('The loop')
    expect(headings()).not.toContain('This week')
    expect(host.textContent).toContain('No rotation yet.')
    // the subtitle stops saying "weekly" once you train in a loop
    expect(subtitle()).toBe('Your routines in a loop')
  })

  it('the loop header can wrap so Add never runs off a 320 px screen', async () => {
    mount({ scheduleMode: 'rotation' })
    const acts = host.querySelector('.rotation .plan-sec-h > .plan-sec-acts')
    expect(acts).toBeTruthy()
    expect(acts.querySelector('button[aria-label="Add routine to the rotation"]')).toBeTruthy()
    const { readFileSync } = await import('node:fs')
    const css = readFileSync(process.cwd() + '/index.css', 'utf8')
    expect(css).toMatch(/^\.plan-sec-h\{[^}]*flex-wrap:wrap/m)
    expect(css).toMatch(/^\.plan-sec-h>\.plan-sec-acts\{[^}]*margin-inline-start:auto/m)
  })

  it('back to Fixed Week with nothing running needs no confirmation', () => {
    mount({ scheduleMode: 'rotation' })
    pickMode('Fixed week')
    expect(confirmSheet).not.toHaveBeenCalled()
    expect(mocks.S.scheduleMode).toBe('week')
  })

  it('Rotation starts a pass from a saved loop', () => {
    mount({ rotation: saved })
    pickMode('Rotation')
    expect(mocks.S.queue).toMatchObject({ ids: ['a', 'b'], rotationId: 'r1', startsOn: todayISO() })
    expect(mocks.S.scheduleMode).toBe('rotation')
  })

  it('leaving a running loop asks first, then keeps the loop and the weekdays', () => {
    mount({ queue: live({ rotationId: 'r1' }), rotation: saved, dayPlan: { [todayISO()]: 'a' } })
    expect(selectedMode()).toBe('Rotation')
    pickMode('Fixed week')
    expect(mocks.S.queue).not.toBe(null)
    expect(confirmSheet).toHaveBeenCalledTimes(1)
    act(() => confirmSheet.mock.calls[0][0].onConfirm())
    expect(mocks.S.queue).toBe(null)
    expect(mocks.S.scheduleMode).toBe('week')
    expect(mocks.S.rotation.sequence).toEqual(['a', 'b'])
    expect(mocks.S.week).toEqual({ 1: ['c'] })
    expect(mocks.S.dayPlan).toEqual({})
  })
})

describe('Plan — the loop', () => {
  it('lists the live pass in order with its state, and keeps the weekdays that hold a routine', () => {
    mount({ queue: live({ rotationId: 'r1' }), rotation: saved })
    expect(names()).toEqual(['A', 'B'])
    expect(rows().map(r => r.querySelector('.ss').textContent)).toEqual(['Up next', 'Later'])
    expect(rows()[0].querySelector('.plan-order').className).toContain('next')
    expect(host.textContent).toContain('0 of 2 done this round.')
    // week[1] = ['c'] rides along beside the pass (effectiveRoutineIds), so it stays in sight
    expect(headings()).toContain('Also on fixed days')
    expect(host.querySelector('.plan-day[data-day="1"] .tt').textContent).toBe('C')
    expect(host.querySelectorAll('.plan-day').length).toBe(1)
  })

  it('a weekday shows only what the loop does not have, and a day with nothing else is left out', () => {
    mount({ queue: live({ rotationId: 'r1' }), rotation: saved, week: { 1: ['a', 'c'], 3: ['b'], 5: ['a'] } })
    expect(headings()).toContain('Also on fixed days')
    expect([...host.querySelectorAll('.plan-day')].map(d => d.dataset.day)).toEqual(['1'])
    expect(host.querySelector('.plan-day[data-day="1"] .tt').textContent).toBe('C')
    remount()
    mount({ queue: live({ rotationId: 'r1' }), rotation: saved, week: { 3: ['b'], 5: ['a'] } })
    expect(headings()).not.toContain('Also on fixed days')
    expect(host.querySelectorAll('.plan-day').length).toBe(0)
  })

  it('the routine list names no weekday for a routine of the running loop, and does again once it is off (#606)', () => {
    const line = name => [...host.querySelectorAll('.lrow, .item, li')].map(e => e.textContent).find(x => x.includes(name) && x.includes('1 exercise'))
    localStorage.setItem('gym_plan_view', 'routines')
    const over = { week: { 1: ['a', 'c'] }, rotation: saved, scheduleMode: 'rotation' }
    mount({ ...over, queue: live({ rotationId: 'r1' }) })
    expect(line('A')).not.toContain('· Mo')
    expect(line('C')).toContain('· Mo')
    mount({ ...over, queue: null, scheduleMode: 'week' })
    expect(line('A')).toContain('· Mo')
  })

  it('a session done this round reads Done and moves Up next along', () => {
    const since = Date.now() - 86400000
    mount({
      queue: live({ since, rotationId: 'r1' }), rotation: saved,
      workouts: [{ id: 'w1', d: todayISO(), start: Date.now() - 1000, routineIds: ['a'], routineId: 'a', name: 'A', entries: [] }],
    })
    expect(rows().map(r => r.querySelector('.ss').textContent)).toEqual(['Done', 'Up next'])
    expect(host.textContent).toContain('1 of 2 done this round.')
  })

  it('adding offers a rest day and every routine, the ones in the loop already as a repeat (#536)', () => {
    mount({ queue: live({ rotationId: 'r1' }), rotation: saved })
    pickLoop('Add')
    const items = menuSheet.mock.calls[0][0].items
    expect(items.map(i => i.label)).toEqual(['Rest day', 'A', 'B', 'C'])
    expect(items[1].sub).toMatch(/adds it again/)
    expect(items[3].sub).toBeUndefined()
    act(() => items[3].onClick())
    expect(mocks.S.queue.ids).toEqual(['a', 'b', 'c'])
    expect(mocks.S.rotation.sequence).toEqual(['a', 'b', 'c'])
  })

  it('Edit is in sight, the ⋯ menu adds and starts over, and Done closes the editing (#586)', () => {
    mount({ queue: live({ rotationId: 'r1' }), rotation: saved })
    expect(byLabel('Add routine to the rotation')).toBeUndefined()
    expect(loopMenu().map(i => i.label)).toEqual(['Add', 'Start the loop over'])
    editLoop()
    expect(byLabel('Loop options')).toBeUndefined()
    expect(byLabel('Add a routine or a rest day')).toBeTruthy()   // adding is an edit too
    expect(host.querySelectorAll('.plan-minus').length).toBe(2)
    click(byLabel('Done'))
    expect(host.querySelectorAll('.plan-minus').length).toBe(0)
    expect(byLabel('Loop options')).toBeTruthy()
  })

  it('Edit reveals the handles; moving one reorders without restarting the pass', () => {
    const since = Date.now() - 86400000
    mount({ queue: live({ since, rotationId: 'r1' }), rotation: saved })
    expect(host.querySelector('[data-reorder-handle]')).toBe(null)
    editLoop()
    const handle = rows()[0].querySelector('[data-reorder-handle]')
    act(() => { handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })) })
    expect(mocks.S.queue.ids).toEqual(['b', 'a'])
    expect(mocks.S.queue.since).toBe(since)
  })

  it('a drag on the handle reorders the loop too', () => {
    mount({ queue: live({ ids: ['a', 'b', 'c'], rotationId: 'r1' }), rotation: { ...saved, sequence: ['a', 'b', 'c'] } })
    editLoop()
    rows().forEach((row, i) => { row.getBoundingClientRect = () => ({ top: i * 68, bottom: i * 68 + 60, height: 60, left: 0, right: 300, width: 300 }) })
    const h = rows()[2].querySelector('[data-reorder-handle]')
    const fire = (type, y) => act(() => { h.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, button: 0, clientY: y })) })
    fire('pointerdown', 166)
    fire('pointermove', 20)
    fire('pointerup', 20)
    expect(mocks.S.queue.ids).toEqual(['c', 'a', 'b'])
  })

  it('removing the last routine keeps Rotation with an empty loop, ready for another routine', () => {
    mount({ queue: live({ ids: ['a'], rotationId: 'r1' }), rotation: { id: 'r1', sequence: ['a'], label: 'My split' } })
    editLoop()
    const minus = rows()[0].querySelector('.plan-minus')
    expect(minus.getAttribute('aria-label')).toBe('Remove ' + routines.find(r => r.id === 'a').name)   // named for its routine
    expect(host.textContent).toContain('Drag to reorder. Tap the minus to take one out.')
    click(minus)
    expect(mocks.S.queue).toBe(null)
    expect(mocks.S.rotation).toEqual({ id: 'r1', sequence: [], label: 'My split' })
    expect(mocks.S.scheduleMode).toBe('rotation')
    expect(mocks.S.week).toEqual({ 1: ['c'] })
    remount()
    expect(selectedMode()).toBe('Rotation')
    expect(host.textContent).toContain('No rotation yet.')
    // swapping the only routine: add another one back in, same rotation id
    click(byLabel('Add routine to the rotation'))
    act(() => menuSheet.mock.calls.at(-1)[0].items.find(i => i.label === 'B').onClick())
    expect(mocks.S.rotation).toMatchObject({ id: 'r1', sequence: ['b'] })
    expect(mocks.S.queue.ids).toEqual(['b'])
  })

  it('a loop built here saves no name of its own, so it follows the language on screen', () => {
    mount({ scheduleMode: 'rotation' })
    click(byLabel('Add routine to the rotation'))
    act(() => menuSheet.mock.calls.at(-1)[0].items.find(i => i.label === 'A').onClick())
    expect(mocks.S.rotation.sequence).toEqual(['a'])
    expect(mocks.S.rotation.label).toBe('')
    expect(mocks.S.queue.label).toBe('')
  })

  it('Start the loop over asks, then rewinds the current round, strictly from now', () => {
    mount({
      queue: live({ since: Date.now() - 5 * 86400000, startsOn: '2026-09-01', rotationId: 'r1' }),
      rotation: saved,
    })
    expect(byLabel('Start the loop over')).toBeUndefined()
    const was = structuredClone(mocks.S)
    pickLoop('Start the loop over')
    expect(mocks.S).toEqual(was)                    // it asks first
    expect(confirmSheet.mock.calls[0][0].message).toContain('with A up next')
    act(() => confirmSheet.mock.calls[0][0].onConfirm())
    expect(mocks.S.queue.startsOn).toBe(todayISO())
    expect(mocks.S.queue.ids).toEqual(['a', 'b'])
    expect(mocks.S.queue.strict).toBe(true)
  })

  it('a round waiting on its first day ends its sentence before the hint', () => {
    const d = new Date(); d.setDate(d.getDate() + 1)
    const tomorrow = isoOf(d)
    mount({ queue: live({ startsOn: tomorrow, rotationId: 'r1' }), rotation: saved })
    expect(host.querySelector('.plan-loop + .sect-f').textContent).toBe('Next round starts ' + fmtDate(tomorrow, true) + '. Training out of order? Tap + and pick another workout.')
  })

  it('a saved loop with no round running offers Start the loop', () => {
    mount({ rotation: saved, scheduleMode: 'rotation' })
    expect(names()).toEqual(['A', 'B'])
    expect(loopMenu().filter(Boolean).map(i => i.label)).toEqual(['Add'])   // no round to throw away
    click(byLabel('Start the loop'))
    expect(mocks.S.queue.ids).toEqual(['a', 'b'])
    expect(mocks.S.queue.rotationId).toBe('r1')
  })
})

describe('Plan — the next 7 days of a loop (#586)', () => {
  const day = n => addDays(todayISO(), n)
  const lines = () => [...host.querySelectorAll('.coming-day')].map(b => [b.querySelector('.coming-t'), b.querySelector('.coming-s')].map(x => x?.textContent ?? '').join(' | '))
  const mine = over => mount({ week: {}, queue: live({ rotationId: 'r1' }), rotation: saved, ...over })

  it('shows what is set and what is open, and only the first open day says what is next', () => {
    mine({ dayPlan: { [day(1)]: 'rest', [day(3)]: 'b', [day(4)]: 'c' } })
    expect(lines()).toEqual(['Open | Next: A', 'Rest day | Set', 'Open | ', 'B | Set', 'C | Set', 'Open | ', 'Open | '])
    expect(host.querySelector('.rotation').textContent).toContain('Whenever you train, the next one not done comes up, whatever the day.')
  })

  it('a tap opens the day sheet of that day', () => {
    mine()
    click(host.querySelectorAll('.coming-day')[2])
    expect(dayOverrideSheet).toHaveBeenCalledWith(day(2))
  })

  it('what was trained today is done', () => {
    mine({ workouts: [{ id: 'w1', d: todayISO(), start: Date.now() - 1000, routineIds: ['a'], name: 'A', entries: [] }] })
    expect(lines().slice(0, 2)).toEqual(['A | Done', 'Open | Next: B'])
  })

  it('only for a loop of your own with something in it: not on fixed weekdays, an empty loop or a coach’s week', () => {
    mount()
    expect(lines()).toEqual([])
    mount({ scheduleMode: 'rotation' })
    expect(lines()).toEqual([])
    mount({ queue: live(), scheduleMode: 'rotation' })
    expect(lines()).toEqual([])
  })

  it('a routine of a later part that was trained already has its tick there', () => {
    mount({
      week: {}, queue: live({ rotationId: 'r1' }), rotation: { id: 'r1', sequence: ['a', 'b', 'rest', 'c'], label: '', at: 0 },
      workouts: [{ id: 'w1', d: todayISO(), start: Date.now() - 1000, routineIds: ['c'], name: 'C', entries: [] }],
    })
    expect(rows().map(r => r.querySelector('.ss').textContent)).toEqual(['Up next', 'Later', 'A day off before the next one', 'Done'])
  })

  it('taking out the last routine of a loop with a rest day in it empties the loop', () => {
    mount({ week: {}, queue: live({ ids: ['a'], rotationId: 'r1' }), rotation: { id: 'r1', sequence: ['a', 'rest'], label: '', at: 0 } })
    editLoop()
    click(rows()[0].querySelector('.plan-minus'))
    expect(mocks.S.rotation.sequence).toEqual([])
    expect(mocks.S.queue).toBe(null)
  })
})

describe('Plan — someone else’s queue, and a broken one', () => {
  it('an externally written pass is locked: no way to switch, no edits, adoption behind a confirm', () => {
    mount({ queue: live(), scheduleMode: 'rotation' })   // no rotationId, no rotation
    expect(selectedMode()).toBe(null)
    expect(host.querySelector('.rotation h4.sec').textContent).toContain('Externally managed')
    expect(byLabel('Build a rotation instead')).toBeUndefined()
    expect(byLabel('Loop options')).toBeUndefined()
    expect(byLabel('Add routine to the rotation')).toBeUndefined()
    expect(rows()[0].querySelectorAll('button').length).toBe(0)
    expect(headings()).toContain('Also on fixed days')
    click(byLabel('Use this rotation'))
    expect(mocks.S.rotation).toBe(null)            // not adopted yet — waiting on the confirm
    act(() => confirmSheet.mock.calls.at(-1)[0].onConfirm())
    expect(mocks.S.rotation.sequence).toEqual(['a', 'b'])
    expect(mocks.S.queue.rotationId).toBe(mocks.S.rotation.id)
    // Adopting drops the planner's name ("My split"): refillAfter would otherwise repeat it on
    // every pass this app generates on its own. It saves no name at all, so Home shows the word
    // in whatever language is on screen (QA 2026-10-06: a saved 'Rotation' stayed English).
    expect(mocks.S.rotation.label).toBe('')
    expect(mocks.S.queue.label).toBe('')
    remount()
    expect(host.textContent).not.toContain('Externally managed')
    expect(selectedMode()).toBe('Rotation')
  })

  it('adopting a coach queue over a different loop of your own says the loop gets replaced', () => {
    mount({ queue: live({ ids: ['b', 'c'] }), rotation: { id: 'r0', sequence: ['a', 'b'], label: 'Mine' }, scheduleMode: 'rotation' })
    click(byLabel('Use this rotation'))
    expect(confirmSheet.mock.calls.at(-1)[0].message).toMatch(/ Your own loop gets replaced\.$/)
    // the same sessions in the same order: nothing of yours is lost, nothing to warn about
    mount({ queue: live({ ids: ['a', 'b'] }), rotation: { id: 'r0', sequence: ['a', 'b'], label: 'Mine' }, scheduleMode: 'rotation' })
    click(byLabel('Use this rotation'))
    expect(confirmSheet.mock.calls.at(-1)[0].message).not.toContain('Your own loop')
  })

  it('a malformed queue offers recovery instead of a loop full of nothing', () => {
    mount({ queue: { ids: ['gone'], since: Date.now() } })
    expect(host.textContent).toContain('This rotation couldn’t be read')
    click(byLabel('Discard it'))
    expect(mocks.S.queue).toBe(null)
  })

  it('Discard it leaves a clear way back in: Rotation starts the saved loop again', () => {
    mount({ queue: { ids: ['gone'], since: Date.now() }, rotation: saved, scheduleMode: 'rotation' })
    click(byLabel('Discard it'))
    expect(mocks.S.queue).toBe(null)
    expect(mocks.S.scheduleMode).toBe('week')
    remount()
    expect(headings()).toContain('This week')
    pickMode('Rotation')
    expect(mocks.S.queue.ids).toEqual(['a', 'b'])
  })

  it('every routine in the loop deleted still leaves a way back in, not a locked editor', () => {
    mount({ routines: [], queue: { ids: ['a', 'b'], since: Date.now() }, rotation: saved, scheduleMode: 'rotation' })
    expect(host.textContent).toContain('This rotation couldn’t be read')
    click(byLabel('Discard it'))
    expect(mocks.S.scheduleMode).toBe('week')
    remount()
    // nothing in the saved loop survives, so Rotation only holds the choice: a fresh build
    pickMode('Rotation')
    expect(mocks.S.queue).toBe(null)
    expect(mocks.S.scheduleMode).toBe('rotation')
  })
})

describe('Plan — Schedule extras', () => {
  it('links to the weekly muscle volume in Stats', () => {
    mount()
    click(byLabel('Weekly muscle volume') || [...host.querySelectorAll('.plan-link button')][0])
    expect(mocks.nav).toHaveBeenCalledWith('/stats?focus=weekly-volume')
  })

  it('has no volume link before there is a routine (Stats has no card to show then)', () => {
    mount({ routines: [], week: {} })
    expect(host.querySelector('.plan-link')).toBe(null)
  })

  it('switches to Routines and remembers it for next time', () => {
    mount()
    const seg = label => [...host.querySelectorAll('.plan-views button')].find(b => b.textContent === label)
    click(seg('Routines'))
    expect(localStorage.getItem('gym_plan_view')).toBe('routines')
    expect(host.querySelector('.plan-week')).toBe(null)
    expect(host.querySelector('.plan-routines')).toBeTruthy()
    act(() => root.unmount()); root = createRoot(host)
    act(() => root.render(<Plan />))
    expect(seg('Routines').className).toContain('on')
    click(seg('Schedule'))
    expect(localStorage.getItem('gym_plan_view')).toBe('schedule')
    expect(host.querySelector('.plan-week')).toBeTruthy()
  })

  it('switching from another view goes to the Schedule, where the change shows', () => {
    localStorage.setItem('gym_plan_view', 'routines')
    mount()
    pickMode('Rotation')
    expect(localStorage.getItem('gym_plan_view')).toBe('schedule')
  })

  it('one Lift menu holds the history, the routine from a past workout, the programmes and the switch', () => {
    mount()
    const items = liftMenu()
    expect(items.map(i => i.label)).toEqual(['All workouts', 'Routine from a past workout', 'Programmes', 'Switch to a rotation'])
    expect(new Set(items.map(i => i.icon)).size).toBe(items.length)   // an icon each
    items[0].onClick()
    expect(mocks.nav).toHaveBeenCalledWith('/history', { state: { from: '/plan' } })
    // #1010: off until there is a workout to start from.
    expect(items.find(i => i.label === 'Routine from a past workout').disabled).toBe(!(mocks.S.workouts || []).length)
  })
})

// #536: a loop with rest days and a routine more than once. The editor shows the whole saved loop;
// the running segment carries the states, a rest is a row of its own.
describe('Plan — rest days and repeats in the loop (#536)', () => {
  it('a routine already in the loop goes in again, and the loop runs as segments', () => {
    mount({ queue: live({ rotationId: 'r1' }), rotation: saved })
    pickLoop('Add')
    act(() => menuSheet.mock.calls[0][0].items.find(i => i.label === 'A').onClick())
    expect(mocks.S.rotation.sequence).toEqual(['a', 'b', 'a'])
    expect(mocks.S.queue.ids).toEqual(['a', 'b'])
    remount()
    expect(names()).toEqual(['A', 'B', 'A'])
  })

  it('a rest day is a row of its own, and the running segment has the states', () => {
    mount({ queue: live({ rotationId: 'r1' }), rotation: { ...saved, sequence: ['a', 'b', 'rest', 'c'], at: 0 } })
    expect(names()).toEqual(['A', 'B', 'Rest day', 'C'])
    const ss = rows().map(r => r.querySelector('.ss').textContent)
    expect(ss[0]).toBe('Up next')
    expect(ss[2]).toBe('A day off before the next one')
    expect(rows()[2].className).toContain('is-rest')
  })

  it('taking out one of two places takes out only that one', () => {
    mount({ queue: live({ rotationId: 'r1' }), rotation: { ...saved, sequence: ['a', 'b', 'a', 'rest'], at: 0 } })
    editLoop()
    // A routine that is in the loop twice says its place, so the two buttons differ (P4).
    expect([...host.querySelectorAll('button.plan-minus')].map(b => b.getAttribute('aria-label'))).toEqual(['Remove 1. A', 'Remove B', 'Remove 3. A', 'Remove Rest day'])
    click(host.querySelector('button.plan-minus[aria-label="Remove 1. A"]'))   // the first one
    expect(mocks.S.rotation.sequence).toEqual(['b', 'a', 'rest'])
  })

  it('while a rest runs, the loop says so', () => {
    const tomorrow = isoOf(new Date(Date.now() + 86400000))
    mount({ queue: live({ rotationId: 'r1', ids: ['c'], startsOn: tomorrow }), rotation: { ...saved, sequence: ['a', 'b', 'rest', 'c'], at: 3 } })
    expect(host.textContent).toContain('Rest day. The loop goes on ' + fmtDate(tomorrow, true) + '.')
  })
})
