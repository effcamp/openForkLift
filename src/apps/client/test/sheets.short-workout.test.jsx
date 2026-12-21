// @vitest-environment happy-dom
// "Short on time" (#476): the quick version of a workout, before it starts and on the way.
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finishWorkoutNow, shortenWorkoutSheet } from '../sheets.tsx'
import { startOrPreview, startShort } from '../components/StartSheets.tsx'
import { leftoversOf } from '../lib/leftovers.ts'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { isWarmupRow } from '@forklift/core/workout-model'

vi.mock('../lib/sound.ts', () => ({ prepareAudio: vi.fn(), beep: vi.fn(), vibrate: vi.fn(), alertBuzz: vi.fn(), unlock: vi.fn() }))

const [WALK, SQUAT, PULLDOWN, CURL] = ['2259', '0043', '0198', '0294']
const S = () => useStore.getState().S
const A = () => S().active
const mounted = []
let host
function mountTopSheet() {
  const sheet = useUI.getState().sheets.at(-1)
  host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push(root)
  act(() => root.render(sheet.render(() => useUI.getState().closeSheet(sheet.id))))
}
const click = name => {
  const button = [...host.querySelectorAll('button')].find(b => b.textContent.trim() === name)
  act(() => button.click())
}
const lines = () => [...host.querySelectorAll('.lrow')].map(r => `${r.querySelector('.lrow-t').textContent}: ${r.querySelector('.lrow-s').textContent}`)
const work = e => e.sets.filter(s => !isWarmupRow(s))

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-06T12:00:00'))
  const lift = { sets: 3, reps: 8, weight: 60, prog: 'linear' }
  const walk = { id: WALK, sets: 1, min: 10, speed: 5 }
  const st = structuredClone(DEF)
  Object.assign(st, {
    routines: [
      { id: 'legs', name: 'Legs', ex: [walk, { id: SQUAT, ...lift }, { id: PULLDOWN, ...lift }, { id: CURL, ...lift }, walk] },
      { id: 'other', name: 'Other', ex: [{ id: CURL, ...lift }] }
    ],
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

describe('before a workout', () => {
  it('shows the short version, takes your changes, and starts exactly that', () => {
    act(() => startShort(['legs']))
    mountTopSheet()
    expect(lines()).toEqual([
      expect.stringMatching(/Left out$/),
      expect.stringMatching(/60.*8, stop with 1 or 2 left$/),
      expect.stringMatching(/60.*8, to failure$/),
      expect.stringMatching(/60.*8, to failure$/),
      expect.stringMatching(/Left out$/)
    ])
    expect(host.textContent).toMatch(/About \d+ min\./)
    act(() => host.querySelectorAll('.lrow')[3].querySelector('button').click())
    act(() => host.querySelectorAll('.lrow')[4].querySelector('button').click())
    expect(lines()[3]).toMatch(/Left out$/)
    click('Start short workout')
    expect(A()).toMatchObject({ short: 30, cur: 1, routineIds: ['legs'] })
    expect(A().entries.map(e => !!e.skipped)).toEqual([true, false, false, true, false])
    expect(work(A().entries[1])).toMatchObject([{ w: 60, r: 8, done: false }])
    expect(work(A().entries[1])[0].failure).toBeUndefined()
    expect(work(A().entries[2])[0].failure).toBe(true)
  })

  it('stays on until the full workout is picked, and the normal start takes no extra tap', () => {
    act(() => startOrPreview(['other']))
    expect(A().entries[0].sets).toHaveLength(3)
    act(() => useStore.getState().update(s => { s.active = null }))
    act(() => startShort(['legs']))
    mountTopSheet()
    click('45 min')
    click('Start short workout')
    expect(S().shortMin).toBe(45)
    act(() => useStore.getState().update(s => { s.active = null }))

    act(() => startOrPreview(['other']))
    expect(A()).toBeNull()
    mountTopSheet()
    expect(host.textContent).toContain('Short on time is on')
    click('Do the full workout')
    expect(S().shortMin).toBeNull()
    expect(A().entries[0].sets).toHaveLength(3)
    expect(A()).not.toHaveProperty('short')
  })

  it('leaves nothing to offer afterwards, and marks the workout', () => {
    act(() => startShort(['legs']))
    mountTopSheet()
    click('Start short workout')
    act(() => useStore.getState().update(s => { s.active.entries[1].sets.forEach(x => { x.done = true }) }))
    act(() => finishWorkoutNow({ cutOpen: true }))
    expect(S().workouts.at(-1)).toMatchObject({ short: 30, routineIds: ['legs'], entries: [{ id: SQUAT, cut: 2 }] })
    expect(leftoversOf({ ...S(), offerUnfinished: true }, '2026-11-07')).toBeNull()
  })
})

describe('on the way', () => {
  const underway = () => {
    act(() => startOrPreview(['legs']))
    act(() => useStore.getState().update(s => {
      s.active.entries[0].sets[0].done = true
      s.active.entries[1].sets[0].done = true
      s.active.cur = 1
    }))
  }

  it('changes only what is not done yet, moves on, and can be undone', () => {
    underway()
    const before = structuredClone(A())
    act(() => shortenWorkoutSheet())
    mountTopSheet()
    // Nothing is left of the walk and of the squat with its hard set done.
    expect(lines().map(l => l.split(':')[0])).toHaveLength(3)
    click('Shorten the workout')
    expect(A()).toMatchObject({ short: 30, cur: 2 })
    expect(A().entries[1]).toMatchObject({ cut: 2, sets: [{ done: true }] })
    expect(work(A().entries[2])).toHaveLength(1)
    expect(A().entries[4].skipped).toBe(true)
    act(() => useUI.getState().toastAction.run())
    expect(A()).toEqual(before)
  })

  it('takes nothing back once another set is done', () => {
    underway()
    act(() => shortenWorkoutSheet())
    mountTopSheet()
    click('Shorten the workout')
    act(() => useStore.getState().update(s => { s.active.entries[2].sets.at(-1).done = true }))
    act(() => useUI.getState().toastAction.run())
    expect(A().short).toBe(30)
  })
})
