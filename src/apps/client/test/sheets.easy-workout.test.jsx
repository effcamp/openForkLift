// @vitest-environment happy-dom
// "Easy session" (#549): a workout made easier for today, before it starts and on the way, and what is left of it after.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSessionEntries } from '@forklift/core/session-start'
import { isWarmupRow } from '@forklift/core/workout-model'
import { finishWorkoutNow, finishWorkoutSheet, makeRestEasy, shortenWorkoutSheet, swapActiveWorkoutToBackup } from '../sheets.tsx'
import { startEasy, startOrPreview } from '../components/StartSheets.tsx'
import { canMakeEasy } from '../lib/easy-session.ts'
import { finishCompare } from '../lib/finish-compare.ts'
import { leftoversOf } from '../lib/leftovers.ts'
import { workoutPerformance } from '../lib/form-insights.ts'
import { editCompletedSession, saveWorkoutEdit } from '../lib/session-edit.ts'
import { keepWarmupsFor } from '../views/workout/screen/keep-in-routine.ts'
import { openProgressionSettings } from '../views/workout/screen/entry-settings.ts'
import { copyActiveSet, deleteActiveSet, doTopSet } from '../views/workout/screen/rows.ts'
import { ExerciseBlock } from '../views/workout/ExerciseBlock.tsx'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'

vi.mock('../lib/sound.ts', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))

const [SQUAT, PULLDOWN, CURL, ROW] = ['0043', '0198', '0294', '0027']
const S = () => useStore.getState().S
const A = () => S().active
const update = fn => act(() => useStore.getState().update(fn))
const mounted = []
let host
function show(node) {
  host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(<MemoryRouter>{node}</MemoryRouter>))
}
function mountTopSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  show(sheet.render(() => useUI.getState().closeSheet(sheet.id)))
}
const click = name => {
  const button = [...host.querySelectorAll('button')].find(b => b.textContent.trim() === name)
  act(() => button.click())
}
const undo = () => act(() => useUI.getState().toastAction.run())
const lines = () => [...host.querySelectorAll('.lrow')].map(r => [...r.querySelectorAll('.lrow-s')].map(x => x.textContent).join(' | '))
const work = e => e.sets.filter(s => !isWarmupRow(s))
const weights = e => work(e).map(s => s.w)
const doAll = () => update(s => { s.active.entries.forEach(e => e.sets.forEach(x => { x.done = true })) })
const next = (st = S()) => buildSessionEntries(st, st.routines[0]).map(e => ({ sets: e.sets, plan: e.plan, target: e.target }))

const block = idx => {
  const none = vi.fn()
  show(<ExerciseBlock entryIdx={idx} onToggle={none} onField={none} onAddSet={none} onAddWarmup={none} onRemoveSet={none} onProgressionSettings={none} />)
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-06T12:00:00'))
  const st = structuredClone(DEF)
  Object.assign(st, {
    routines: [{
      id: 'legs', name: 'Legs', ex: [
        { id: SQUAT, sets: 1, reps: 5, weight: 100, prog: 'linear', warmupSets: 2, backoffSets: { sets: 2, pct: 20, reps: 8 } },
        { id: PULLDOWN, sets: 3, reps: 8, weight: 60, prog: 'linear', subs: [ROW] },
        { id: CURL, sets: 2, reps: 10, weight: 20, prog: 'linear' }
      ]
    }],
    workouts: [], active: null
  })
  useStore.setState({ S: st, user: null })
  useUI.setState({ sheets: [], toastMsg: '', toastAction: null, timer: null, work: null })
})
afterEach(() => {
  mounted.splice(0).forEach(r => { act(() => r.unmount()) })
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const startIt = (minutes = null) => {
  act(() => startEasy(['legs'], minutes))
  mountTopSheet()
  click('Start easy session')
}

describe('before a workout', () => {
  it('shows what it will be, starts that, and is for today only', () => {
    act(() => startEasy(['legs']))
    mountTopSheet()
    expect(lines()).toEqual([
      expect.stringMatching(/^2 × 80.*8 \| Optional: 100.*5$/),
      expect.stringMatching(/^2 × 5\d.*8$/),
      expect.stringMatching(/^1\d.*10$/)
    ])
    expect(host.textContent).toContain('Just for today.')
    click('Start easy session')
    expect(A()).toMatchObject({ easy: true, routineIds: ['legs'] })
    expect(A()).not.toHaveProperty('short')
    expect(weights(A().entries[0])).toEqual([80, 80])
    // Nothing of it is a setting: the next Start is the planned workout.
    update(s => { s.active = null })
    act(() => startOrPreview(['legs']))
    expect(weights(A().entries[0])).toEqual([100, 80, 80])
    expect(A()).not.toHaveProperty('easy')
  })

  it('goes with the minutes there are, without switching short on time on', () => {
    startIt(45)
    expect(A()).toMatchObject({ easy: true, short: 45 })
    expect(A().entries.map(e => work(e).length)).toEqual([1, 1, 1])
    expect(A().entries[0]).toMatchObject({ optional: { sets: [{ w: 100, r: 5 }] } })
    expect(A().entries.flatMap(work).some(s => s.failure)).toBe(false)
    expect(S().shortMin ?? null).toBeNull()
  })

  it('takes what you take out, and can still be started as planned', () => {
    act(() => startEasy(['legs']))
    mountTopSheet()
    act(() => host.querySelectorAll('.lrow button')[1].click())
    expect(lines()[1]).toBe('Left out')
    click('Start as planned')
    expect(A()).not.toHaveProperty('easy')
    expect(A().entries.map(e => work(e).length)).toEqual([3, 3, 2])
  })
})

describe('on the way', () => {
  const underway = () => {
    act(() => startOrPreview(['legs']))
    update(s => { s.active.entries[0].sets.forEach(x => { x.done = true }) })
  }

  it('changes only what is not done yet, and can be undone', () => {
    underway()
    const before = structuredClone(A())
    act(() => makeRestEasy())
    expect(A()).toMatchObject({ easy: true, cur: 1 })
    expect(A().entries[0]).toEqual(before.entries[0])
    expect(work(A().entries[1])).toHaveLength(2)
    expect(canMakeEasy(S(), A())).toBe(false)
    undo()
    expect(A()).toEqual({ ...before, cur: 0 })
    expect(canMakeEasy(S(), A())).toBe(true)
  })

  it('goes by last time as well, and the Undo has the step up back', () => {
    act(() => startOrPreview(['legs']))
    doAll()
    act(() => finishWorkoutNow({ cutOpen: true }))
    vi.setSystemTime(new Date('2026-11-08T12:00:00'))
    act(() => startOrPreview(['legs']))
    const before = A().entries.map(weights)
    expect(before).toEqual([[105, 85, 85], [65, 65, 65], [22.5, 22.5]])
    act(() => makeRestEasy())
    expect(A().entries.map(weights)).toEqual([[80, 80], [55, 55], [17.5]])
    undo()
    expect(A().entries.map(weights)).toEqual(before)
  })

  it('can be shortened afterwards, and that undone, still easy', () => {
    underway()
    act(() => makeRestEasy())
    act(() => shortenWorkoutSheet())
    mountTopSheet()
    click('Shorten the workout')
    expect(A()).toMatchObject({ easy: true, short: 30 })
    expect(work(A().entries[1])).toHaveLength(1)
    undo()
    expect(A().easy).toBe(true)
    expect(A()).not.toHaveProperty('short')
  })

  it('keeps an exercise easy when another takes its place', () => {
    startIt()
    act(() => swapActiveWorkoutToBackup(1, ROW))
    expect(A().entries[1]).toMatchObject({ id: ROW, easy: true })
    expect(work(A().entries[1])).toHaveLength(2)
  })
})

describe('the top set', () => {
  it('stands optional between the warm-ups and the lighter sets, and is back with one tap', () => {
    startIt()
    block(0)
    const row = host.querySelector('.opt-top')
    expect(row.textContent).toMatch(/Top set, optional today.*100.*5.*Do it/)
    expect(row.getAttribute('aria-label')).toMatch(/Do the top set: 100.*5/)
    expect(host.textContent).toContain('Stop each set with about 3 reps left.')
    act(() => row.click())
    expect(host.querySelector('.opt-top')).toBeNull()
    expect(weights(A().entries[0])).toEqual([100, 80, 80])
    expect(A().entries[0]).not.toHaveProperty('easy')
    undo()
    expect(host.querySelector('.opt-top')).not.toBeNull()
    expect(weights(A().entries[0])).toEqual([80, 80])
  })

  it('has the lighter sets as last time after a step up, and as planned once it is back', () => {
    act(() => startOrPreview(['legs']))
    doAll()
    act(() => finishWorkoutNow({ cutOpen: true }))
    vi.setSystemTime(new Date('2026-11-08T12:00:00'))
    act(() => startEasy(['legs']))
    mountTopSheet()
    expect(lines()).toEqual([
      expect.stringMatching(/^2 × 80.*8 \| Optional: 105.*5$/),
      expect.stringMatching(/^2 × 55.*8$/),
      expect.stringMatching(/^17\.5.*10$/)
    ])
    click('Start easy session')
    act(() => doTopSet(0))
    expect(weights(A().entries[0])).toEqual([105, 85, 85])
    expect(useUI.getState().toastMsg).toBe('Top set is back in, the lighter sets as planned')
    undo()
    expect(weights(A().entries[0])).toEqual([80, 80])
    // Done already, they stay as they were, and nothing says otherwise.
    update(s => { work(s.active.entries[0]).forEach(x => { x.done = true }) })
    act(() => doTopSet(0))
    expect(weights(A().entries[0])).toEqual([105, 80, 80])
    expect(useUI.getState().toastMsg).toBe('Top set is back in')
  })

  it('takes the rest a later set started along', () => {
    startIt()
    const first = A().entries[0].sets.findIndex(s => !isWarmupRow(s))
    act(() => useUI.getState().startRest(90, 0, { forSet: first }))
    act(() => doTopSet(0))
    expect(useUI.getState().timer.forSet).toBe(first + 1)
    act(() => useUI.getState().stopRest())
  })

  it('keeps its place when a set before it goes, comes back or is copied', () => {
    update(s => { s.routines[0].ex[0] = { id: SQUAT, sets: 3, reps: 8, pyramid: [12, 10, 8], pyramidWeight: [50, 55, 80], prog: 'off' } })
    startIt()
    const at = () => A().entries[0].optional.at
    expect([at(), weights(A().entries[0])]).toEqual([2, [50, 55]])
    act(() => { deleteActiveSet(0, 0) })
    expect(at()).toBe(1)
    undo()
    expect(at()).toBe(2)
    act(() => { copyActiveSet(0, 0) })
    act(() => doTopSet(0))
    expect(weights(A().entries[0])).toEqual([50, 50, 55, 80])
  })

  it('is still the one that waits when a lighter set is done and the settings are saved', () => {
    startIt()
    const save = () => act(() => {
      openProgressionSettings(0)
      const sheet = useUI.getState().sheets.at(-1)
      const { existing, onSave } = sheet.render(() => {}).props
      onSave(existing)
      useUI.getState().closeSheet(sheet.id)
    })
    update(s => { work(s.active.entries[0])[0].done = true })
    save()
    expect(work(A().entries[0]).map(s => [s.w, s.done])).toEqual([[80, true], [80, false]])
    expect(A().entries[0].optional.sets).toMatchObject([{ w: 100, r: 5 }])
  })

  it('stays put when a set was ticked before the Undo', () => {
    startIt()
    act(() => doTopSet(0))
    update(s => { s.active.entries[0].sets.find(x => x.w === 100).done = true })
    undo()
    expect(weights(A().entries[0])).toEqual([100, 80, 80])
  })

  it('is what the warm-ups are kept against in the routine', () => {
    const kept = () => {
      act(() => keepWarmupsFor({ S: S(), A: A(), editing: false }, 0)())
      const rows = S().routines[0].ex[0].warmupRows
      update(s => { delete s.routines[0].ex[0].warmupRows; delete s.routines[0].ex[0].warmupMode })
      return rows
    }
    act(() => startOrPreview(['legs']))
    const planned = kept()
    expect(planned).toHaveLength(2)
    act(() => makeRestEasy())
    expect(kept()).toEqual(planned)
  })
})

describe('afterwards', () => {
  const finish = () => act(() => finishWorkoutNow({ cutOpen: true }))

  it('is an ordinary workout of its routine, marked easy, and the next targets are as if it was not there', () => {
    act(() => startOrPreview(['legs']))
    doAll()
    finish()
    const before = next()
    const kept = structuredClone(S().exWeights)
    vi.setSystemTime(new Date('2026-11-08T12:00:00'))
    startIt()
    doAll()
    finish()
    expect(S().workouts.at(-1)).toMatchObject({ easy: true, routineIds: ['legs'], entries: [{ easy: true, cut: 1 }, { easy: true }, { easy: true }] })
    expect(S().workouts.at(-1).entries.some(e => 'optional' in e)).toBe(false)
    expect(next()).toEqual(before)
    expect(S().exWeights).toEqual(kept)
    expect(leftoversOf({ ...S(), offerUnfinished: true }, '2026-11-09')).toBeNull()
    expect(workoutPerformance(S())).toHaveLength(1)
    // The summary compares nothing with what was easier on purpose.
    expect(finishCompare(S(), S().workouts.at(-1)).map(r => [r.easy, r.trend])).toEqual([[true, null], [true, null], [true, null]])
  })

  it('can be finished early, and has one way to: nothing in it counts as missed', () => {
    startIt()
    update(s => { s.active.entries[0].sets.forEach(x => { x.done = true }) })
    act(() => finishWorkoutSheet())
    mountTopSheet()
    expect(host.textContent).toContain('Nothing counts as missed')
    expect(host.textContent).not.toMatch(/Ran out of time|count as missed/)
    act(() => [...host.querySelectorAll('.menu-item')].find(b => b.textContent.includes('Finish and save')).click())
    expect(S().active).toBeNull()
    expect(S().workouts.at(-1)).toMatchObject({ easy: true })
  })

  it('counts the top set once it was done after all, the record included', () => {
    act(() => startOrPreview(['legs']))
    doAll()
    finish()
    vi.setSystemTime(new Date('2026-11-08T12:00:00'))
    startIt()
    act(() => doTopSet(0))
    const [{ w: today }] = work(A().entries[0])
    doAll()
    finish()
    const w = S().workouts.at(-1)
    expect(w.entries[0]).not.toHaveProperty('easy')
    expect(w.prs).toContain(SQUAT)
    expect(S().exWeights[SQUAT].w).toBe(today)
    const [squat] = next()
    expect(squat.sets.find(s => !isWarmupRow(s)).w).toBeGreaterThan(today)
  })

  it('stays easy when the saved workout is edited', () => {
    startIt()
    doAll()
    finish()
    update(s => { editCompletedSession(s, s.workouts.at(-1)) })
    update(s => { work(s.active.entries[1])[0].r = 6 })
    update(s => { saveWorkoutEdit(s) })
    expect(S().workouts.at(-1)).toMatchObject({ easy: true, entries: [{ easy: true }, { easy: true }, { easy: true }] })
  })
})
