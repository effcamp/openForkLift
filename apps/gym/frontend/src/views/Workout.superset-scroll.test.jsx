import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { parseHTML } from 'linkedom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Workout from './Workout.tsx'
import { effortPickerSheet } from '../sheets.tsx'
import { menuItemsOf } from '../lib/menu-items.ts'

// A menu's actions in order, whether it came as one list or in groups (menuSheet `sections`).

// In the workout list a superset is one unit, and a tick that moves the marker to the partner
// brings the partner's exercise block up under the pinned header. Rating the set instead (RIR or RPE, one picker) closes the
// picker and ticks the set in the same tap, and the sheet's un-pin puts the page back where it
// stood, now and a frame later (components/Modals.tsx): a scroll asked for in that same commit
// was undone a few ms later, every time, and the partner's row stayed below the fold. So the
// card's scroll waits for the restore (afterScrollRestore), and reads the row when the wait is
// over: the store clones the whole state on every write and the row refs are keyed by entry.
const mocks = vi.hoisted(() => {
  const state = {
    S: null, timer: null, work: null,
    startRest: vi.fn(), startWork: vi.fn(), toast: vi.fn(), menuSheet: vi.fn(),
    stopRest: null, stopWork: null,
    afterScrollRestore: vi.fn(fn => { fn(); return () => {} }),
    scrollRestorePending: vi.fn(() => false),
  }
  state.stopRest = vi.fn(() => { state.timer = null })
  state.stopWork = vi.fn(() => { state.work = null })
  state.storeSnapshot = () => ({
    S: state.S,
    user: null,
    update: mut => { const next = structuredClone(state.S); mut(next); state.S = next },
  })
  state.uiSnapshot = () => ({
    timer: state.timer, work: state.work,
    startRest: state.startRest, stopRest: state.stopRest, stopWork: state.stopWork,
    shiftRestOwner: vi.fn(), startWork: state.startWork, toast: state.toast,
  })
  return state
})

vi.mock('../store/gym-records.ts', () => import('../test-utils/gym-records.ts'))
vi.mock('../store/useStore.ts', () => {
  const useStore = selector => selector(mocks.storeSnapshot())
  useStore.getState = mocks.storeSnapshot
  return { useStore }
})
vi.mock('../store/useUI.ts', () => {
  const useUI = selector => selector ? selector(mocks.uiSnapshot()) : mocks.uiSnapshot()
  useUI.getState = mocks.uiSnapshot
  return { useUI }
})
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }))
vi.mock('../sheets.tsx', () => ({
  startFlow: vi.fn(), exercisePicker: vi.fn(), exConfigSheet: vi.fn(), exerciseDetailSheet: vi.fn(),
  finishWorkout: vi.fn(), finishWorkoutSheet: vi.fn(), exitWorkoutEdit: vi.fn(), workoutCompleteSheet: vi.fn(), confirmSheet: vi.fn(),
  swapActiveWorkoutExercise: vi.fn(), menuSheet: mocks.menuSheet, barWeightSheet: vi.fn(),
  exerciseNoteSheet: vi.fn(), sessionNoteSheet: vi.fn(), renameWorkoutSheet: vi.fn(),
  effortPickerSheet: vi.fn(), exerciseHistorySheet: vi.fn(), addRoutineToSessionSheet: vi.fn(),
}))
vi.mock('../components/Media.tsx', () => ({ default: () => null }))
vi.mock('../components/Modals.tsx', () => ({ afterScrollRestore: mocks.afterScrollRestore, scrollRestorePending: mocks.scrollRestorePending }))
vi.mock('../lib/api.ts', () => ({
  api: vi.fn(() => Promise.resolve({})), IS_APPLE: false, IS_ANDROID: false, BIO: 'biometrics',
}))

let dom, root, container

// The ids are real library ones so the card has names to show.
const lifted = (id, sg) => ({
  id, sg,
  target: { mode: 'reps', sets: 3, reps: 8, weight: 60, restSec: 60 },
  sets: Array.from({ length: 3 }, () => ({ r: 8, w: 60, done: false })),
})

function installDom() {
  const parsed = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>')
  dom = parsed.window
  globalThis.window = dom
  globalThis.document = dom.document
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.navigator })
  for (const key of ['HTMLElement', 'Node', 'Element', 'Event', 'Blob']) globalThis[key] = dom[key]
  dom.Element.prototype.scrollIntoView = vi.fn()
  dom.requestAnimationFrame = () => 0
  dom.cancelAnimationFrame = () => {}
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.getElementById('root')
  root = createRoot(container)
}

async function mount(entries, cur = 0, active = {}, prep = null) {
  mocks.S = {
    unit: 'kg', restSec: 90, sound: false, effort: 'none', gifSize: 'full',
    workouts: [], exWeights: {}, routines: [],
    active: { id: 'active', name: 'Test workout', start: Date.now(), cur, entries, ...active },
  }
  installDom()
  prep?.()   // anything the first render must already find on the DOM: the screen's geometry
  await act(async () => { root.render(React.createElement(Workout)) })
}

async function press(button) {
  expect(button).toBeTruthy()
  await act(async () => { button.dispatchEvent(new dom.Event('click', { bubbles: true })) })
}

// The mocked store is a plain snapshot with nothing subscribed to it, so a change reaches the
// DOM only on the next render. Tests that read the screen ask for one.
const rerender = () => act(async () => { root.render(React.createElement(Workout)) })

beforeEach(() => {
  mocks.timer = null; mocks.work = null
  // The default runs a queued scroll at once; a test that defers one must not leak that into the next.
  mocks.afterScrollRestore.mockReset(); mocks.afterScrollRestore.mockImplementation(fn => { fn(); return () => {} })
  mocks.scrollRestorePending.mockReset(); mocks.scrollRestorePending.mockImplementation(() => false)
  mocks.startRest.mockClear(); mocks.startWork.mockClear()
  mocks.stopRest.mockClear(); mocks.stopWork.mockClear(); mocks.menuSheet.mockClear()
  effortPickerSheet.mockClear()
})
afterEach(async () => {
  if (root) await act(async () => { root.unmount() })
  root = null; container = null; dom = null
})

describe('the superset card after a rating', () => {
  const superset = () => [lifted('0025', 'g'), lifted('0043', 'g'), lifted('0001', 'h')]
  const partnerBlock = () => container.querySelector('.ss-ex[data-exidx="1"]')
  // scrollIntoView's `this` is the row it was asked to bring in.
  const watchScrolls = () => { const seen = []; dom.Element.prototype.scrollIntoView = vi.fn(function () { seen.push(this) }); return seen }
  // Where every row stands on a 659 px screen (linkedom lays nothing out): 400 is in view, 889 is
  // below the fold.
  const rowsAt = top => { dom.innerHeight = 659; dom.Element.prototype.getBoundingClientRect = () => ({ top, bottom: top + 44, left: 0, right: 390, width: 390, height: 44 }) }

  it.each(['rir', 'rpe'])('%s: the scroll waits for the sheet to hand the page back, then lands on the partner', async kind => {
    await mount(superset(), 0)
    mocks.S = { ...mocks.S, effort: kind }; await rerender()
    const seen = watchScrolls()
    await press(container.querySelector('.setrow:not(.done) .effcell.is-empty'))
    const [pickedKind, , pick] = effortPickerSheet.mock.calls.at(-1)
    expect(pickedKind).toBe(kind)
    // The picker closes in this same commit: Modals.jsx hands the page back later.
    const queued = []
    mocks.afterScrollRestore.mockImplementationOnce(fn => { queued.push(fn); return () => {} })
    const rating = kind === 'rpe' ? 8 : 2
    await act(async () => { pick(rating) })
    await rerender()
    expect(mocks.S.active.entries[0].sets[0].done).toBe(true)
    expect(mocks.S.active.entries[0].sets[0][kind]).toBe(rating)
    expect(mocks.S.active.cur).toBe(1)
    expect(queued).toHaveLength(1)
    expect(seen).toHaveLength(0)
    // Another write lands before the wait is over. Every write clones the whole state, so the
    // entry the asking render had is under no row ref any more.
    mocks.storeSnapshot().update(s => { s.active.entries[2].sets[0].w = 62.5 }); await rerender()
    await act(async () => { queued[0]() })
    expect(seen).toEqual([partnerBlock()])
  })

  it('a plain tick scrolls at once, as it did', async () => {
    await mount(superset(), 0)
    const seen = watchScrolls()
    await press(container.querySelector('[role="checkbox"]'))
    await rerender()
    expect(mocks.S.active.cur).toBe(1)
    expect(seen).toEqual([partnerBlock()])
  })

  it('unpairing during the wait cancels the queued scroll', async () => {
    await mount(superset(), 0)
    mocks.S = { ...mocks.S, effort: 'rir' }; await rerender()
    const seen = watchScrolls()
    await press(container.querySelector('.setrow:not(.done) .effcell.is-empty'))
    const [, , pick] = effortPickerSheet.mock.calls.at(-1)
    const cancel = vi.fn(); const queued = []
    mocks.afterScrollRestore.mockImplementationOnce(fn => { queued.push(fn); return cancel })
    await act(async () => { pick(2) })
    await rerender()
    expect(queued).toHaveLength(1)
    // The queued callback never re-checks the pairing: the effect's cleanup is what stops it.
    mocks.storeSnapshot().update(s => { delete s.active.entries[0].sg; delete s.active.entries[1].sg }); await rerender()
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(seen).toEqual([])
  })

  // The effect also runs on mount and on pairing. Neither is a move, so neither scrolls.
  it('does not scroll on mount when the row is on screen', async () => {
    await mount(superset(), 0, {}, () => rowsAt(400))
    expect(dom.Element.prototype.scrollIntoView).not.toHaveBeenCalled()
  })
  it('does not scroll when two exercises are paired', async () => {
    await mount([lifted('0025'), lifted('0043'), lifted('0001')], 0)
    rowsAt(400); const seen = watchScrolls()
    mocks.storeSnapshot().update(s => { s.active.entries[0].sg = 'g'; s.active.entries[1].sg = 'g' }); await rerender()
    expect(container.querySelectorAll('.setrow')).toHaveLength(9)
    expect(seen).toEqual([])
  })
  // Exercise ⋯ → Move up: the unit changes place and the marker's index follows it. Not a move,
  // so an on-screen row stays where it is.
  it('moving the marker\'s unit up or down does not scroll', async () => {
    await mount([lifted('0001'), lifted('0025', 'g'), lifted('0043', 'g')], 1, {}, () => rowsAt(400))
    const seen = watchScrolls()
    // Through the exercise's own ⋯ menu, as a thumb does it: the move records the marker's new
    // index itself, which is what tells it apart from a real move.
    await press(container.querySelectorAll('button[aria-label^="More, "]')[1])
    const items = menuItemsOf(mocks.menuSheet.mock.calls.at(-1)[0])
    await act(async () => { items.find(i => i.label === 'Move up').onClick() })
    await rerender()
    expect(mocks.S.active.entries[0].id).toBe('0025')
    expect(mocks.S.active.cur).toBe(0)
    expect(seen).toEqual([])
    // …while the tick that moves the marker to the partner still brings it up.
    await press(container.querySelector('[role="checkbox"]'))
    await rerender()
    expect(mocks.S.active.cur).toBe(1)
    expect(seen).toEqual([partnerBlock()])
  })
  // Two rows of the same exercise in one superset: the tick from one to the other is a move all
  // the same (judged by index), so rating the first still brings up the second, through the wait,
  // with the picker's restore pending.
  it('rating a set in a same-exercise superset still brings up the partner', async () => {
    await mount([lifted('0025', 'g'), lifted('0025', 'g'), lifted('0001')], 0, {}, () => rowsAt(400))
    mocks.S = { ...mocks.S, effort: 'rir' }; await rerender()
    const seen = watchScrolls()
    await press(container.querySelector('.setrow:not(.done) .effcell.is-empty'))
    const [, , pick] = effortPickerSheet.mock.calls.at(-1)
    mocks.scrollRestorePending.mockImplementation(() => true)
    const queued = []
    mocks.afterScrollRestore.mockImplementationOnce(fn => { queued.push(fn); return () => {} })
    await act(async () => { pick(2) })
    await rerender()
    expect(mocks.S.active.cur).toBe(1)
    expect(queued).toHaveLength(1)
    await act(async () => { queued[0]() })
    expect(seen).toEqual([partnerBlock()])
  })
  // The installed app runs under the translucent status bar, and the connection bar sits below it
  // while there is no server: a row up there is not on screen.
  // The rest and tab bars are fixed over the page: a row under either is not on screen.
})
