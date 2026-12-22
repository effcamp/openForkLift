// @vitest-environment happy-dom
// Bug bash 2026-12-22: a weight typed in Exercise settings during a workout was put back to the progression's
// without a word, while the reps typed beside it were taken.
import { beforeEach, describe, expect, it } from 'vitest'
import { buildCompletedWorkout } from '@forklift/core/finish-workout'
import { nextPrescription } from '@forklift/core/progression'
import { buildSessionEntries } from '@forklift/core/session-start'
import { isWarmupRow } from '@forklift/core/workout-model'
import { DEF, useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { openProgressionSettings } from '../views/workout/screen/entry-settings.ts'

const BENCH = '0025'
const S = () => useStore.getState().S
const entry = () => S().active.entries[0]
const work = () => entry().sets.filter(s => !isWarmupRow(s))
const weights = () => work().map(s => s.w)

// The routine plans 60; 67.5 went well last time, so today opens at 70.
function start(over = {}, state = {}) {
  const cfg = { id: BENCH, mode: 'reps', sets: 3, reps: 10, weight: 60, inc: 2.5, prog: 'linear', ...over }
  const routine = { id: 'push', name: 'Push', ex: [cfg] }
  const st = { ...JSON.parse(JSON.stringify(DEF)), ...state, routines: [routine] }
  const last = buildSessionEntries(st, routine)[0]
  last.target = { ...last.target, weight: 67.5 }
  last.sets = last.sets.filter(s => !isWarmupRow(s)).map(s => ({ ...s, w: 67.5, done: true, ...(s.sides ? { sides: { L: { ...s.sides.L, w: 67.5, done: true }, R: { ...s.sides.R, w: 67.5, done: true } } } : {}) }))
  st.workouts = [{ id: 'w1', d: '2026-12-01', start: 1, end: 2, routineIds: ['push'], routineId: 'push', entries: [{ ...last, rid: 'push' }] }]
  st.active = { id: 'now', d: '2026-12-03', start: Date.now(), routineIds: ['push'], routineId: 'push', name: 'Push', bw: null, cur: 0, entries: buildSessionEntries(st, routine).map(e => ({ ...e, rid: 'push' })) }
  useStore.setState({ S: st, user: null })
  return { cfg, routine }
}
// What the sheet opened with, changed and saved.
function settings(change) {
  openProgressionSettings(0)
  const sheet = useUI.getState().sheets.at(-1)
  const { existing, onSave } = sheet.render(() => {}).props
  onSave({ ...existing, ...change })
  useUI.getState().closeSheet(sheet.id)
  return existing
}
const tick = i => useStore.getState().update(s => { s.active.entries[0].sets.filter(x => !isWarmupRow(x))[i].done = true })

beforeEach(() => {
  localStorage.clear()
  useUI.setState({ sheets: [] })
})

describe('a weight typed in Exercise settings during a workout', () => {
  it('goes on every open set, with the reps typed beside it', () => {
    start()
    expect(weights()).toEqual([70, 70, 70])
    settings({ weight: 75, reps: 9 })
    expect(work().map(s => [s.w, s.r])).toEqual([[75, 9], [75, 9], [75, 9]])
    expect(entry().target.weight).toBe(75)
  })

  it('leaves the ticked sets as they were done', () => {
    start()
    tick(0)
    settings({ weight: 75 })
    expect(weights()).toEqual([70, 75, 75])
    expect(work()[0].done).toBe(true)
  })

  it('is what the sheet shows again, and stays when something else is changed there', () => {
    start()
    settings({ weight: 75 })
    expect(settings({ reps: 8 }).weight).toBe(75)
    expect(work().map(s => [s.w, s.r])).toEqual([[75, 8], [75, 8], [75, 8]])
  })

  it('left alone, the weight is still the progression’s', () => {
    start()
    settings({ sets: 4 })
    expect(entry().plan.typed).toBeUndefined()
    expect(entry().planned.weight).toBe(60)
    start()
    settings({})
    expect(weights()).toEqual([70, 70, 70])
  })

  it('the warm-ups lead up to it, and the line no longer explains another weight', () => {
    start({ warmupSets: 2 })
    settings({ weight: 100 })
    const warm = entry().sets.filter(isWarmupRow).map(s => s.w)
    expect(warm).toHaveLength(2)
    expect(warm.at(-1)).toBeGreaterThan(70)
    expect(entry().plan.why).toBeUndefined()
  })

  it.each([
    ['per side', { side: true, reps: 20 }, {}],
    ['with progression off', { prog: 'off' }, {}],
    ['with progression off, from the last session', { prog: 'off' }, { startFrom: 'last' }],
    ['with an RPE target, also after a set that felt harder', { rpeTarget: 7 }, {}],
  ])('%s', (name, over, state) => {
    start(over, state)
    if (over.rpeTarget) {
      tick(0)
      useStore.getState().update(s => { s.active.entries[0].sets.filter(x => !isWarmupRow(x))[0].rpe = 10 })
    }
    settings({ weight: 75 })
    expect(weights().slice(1)).toEqual([75, 75])
  })

  it('is today’s: the next workout goes on from it, and the routine keeps its own', () => {
    const { cfg, routine } = start()
    settings({ weight: 75 })
    for (const i of [0, 1, 2]) tick(i)
    const saved = buildCompletedWorkout(S().active, { end: Date.now() })
    expect(saved.entries[0].planned.weight).toBe(60)
    expect(S().routines[0].ex[0].weight).toBe(60)
    const next = nextPrescription({ ...S(), active: null, workouts: [...S().workouts, saved] }, cfg, routine)
    expect(next).toMatchObject({ kind: 'up', weight: 77.5 })
  })

  // 0652 is the pull-up: its weight is what is hung on.
  it('none is added to a bodyweight exercise any more, also for the next workout', () => {
    const { cfg, routine } = start({ id: '0652', bodyweight: true })
    expect(weights()).toEqual([70, 70, 70])
    settings({ weight: 0 })
    expect(weights()).toEqual([0, 0, 0])
    useStore.getState().update(s => { s.active.entries[0].sets.forEach(x => { x.done = true }) })
    const saved = buildCompletedWorkout(S().active, { end: Date.now() })
    expect(nextPrescription({ ...S(), active: null, workouts: [...S().workouts, saved] }, cfg, routine).weight || 0).toBeLessThan(5)
  })

  it('body weight switched on is no weight typed', () => {
    start({ id: '0025' })
    settings({ bodyweight: true, weight: 0 })
    expect(entry().plan?.typed).toBeUndefined()
  })

  it('goes on every set of a bodyweight pyramid, which has one weight', () => {
    start({ id: '0652', bodyweight: true, pyramid: [10, 8, 6] })
    settings({ weight: 80 })
    expect(weights()).toEqual([80, 80, 80])
  })
})
