import { describe, expect, it } from 'vitest'
import { plannedDays, workoutSummaries } from '@/modules/training/summary'

describe("the gym's training, read", () => {
  it('reads working volume and the best estimate per recognised lift, in kg', () => {
    const state = {
      unit: 'lb',
      customEx: [{ id: 'c1', name: 'Landmine press' }],
      workouts: [{
        d: '2026-10-08', name: 'Push', start: 0, end: 3_600_000,
        entries: [
          { id: '0025', sets: [{ w: 95, r: 10, phase: 'warmup', done: true }, { w: 185, r: 5, done: true }, { w: 205, r: 3, done: true }, { w: 225, r: 1, done: false }] },
          { id: 'c1', sets: [{ w: 60, r: 8, done: true }] },
          { id: '9999', sets: [{ w: 50, r: 12, done: true }] },
          { id: '0652', sets: [{ w: 0, r: 8, done: true }] },
        ],
      }],
    }
    const [w] = workoutSummaries(state, '2026-10-10')
    expect(w.sets).toBe(6) // the undone single drops out, the warm-up still counts as a set
    const kg = (lb: number) => lb * 0.45359237
    expect(w.volumeKg).toBe(Math.round(kg(185) * 5 + kg(205) * 3 + kg(60) * 8 + kg(50) * 12))
    expect(w.lifts).toEqual([
      { id: '0025', key: 'bench', name: null, e1rm: Math.round(Math.max(kg(185) * (1 + 5 / 30), kg(205) * 1.1) * 10) / 10 },
      { id: 'c1', key: null, name: 'Landmine press', e1rm: Math.round(kg(60) * (1 + 8 / 30) * 10) / 10 },
    ])
  })

  it('counts what was made easier for the day, but takes no strength from it', () => {
    const sets = [{ w: 60, r: 8, done: true }]
    const [w] = workoutSummaries({ unit: 'kg', workouts: [{ d: '2026-10-08', entries: [{ id: '0025', easy: true, sets }, { id: '0043', sets }] }] }, '2026-10-10')
    expect(w).toMatchObject({ sets: 2, volumeKg: 960 })
    expect(w.lifts?.map((l) => l.id)).toEqual(['0043'])
  })

  it('summarises workouts and reads the plan for the coming days', () => {
    const state = {
      workouts: [
        { d: '2026-10-08', name: 'Push', start: 0, end: 52 * 60_000, prs: ['bench'], entries: [{ sets: [{ done: true }, { done: true }] }, { sets: [{ done: true }, { done: false }] }] },
        { d: '2024-01-01', name: 'Old', entries: [] },
        { d: 'nope', name: 'Bad' },
      ],
      routines: [{ id: 'r1', name: 'Pull' }, { id: 'r2', name: 'Legs' }],
      week: { '6': 'r1', '0': 'r2' },
      dayPlan: { '2026-10-12': 'rest' },
    }
    expect(workoutSummaries(state, '2026-10-10')).toEqual([{ d: '2026-10-08', name: 'Push', minutes: 52, sets: 3, prs: 1, endMs: 52 * 60_000 }])
    const plan = plannedDays(state, '2026-10-10') // a Saturday
    expect(plan['2026-10-10']).toBe('Pull')
    expect(plan['2026-10-11']).toBe('Legs')
    expect(plan['2026-10-12']).toBe('rest')
    expect(plan['2026-10-13']).toBeUndefined()
  })
  it('reads a week whose days hold a list of routines', () => {
    const state = {
      routines: [{ id: 'r1', name: 'Push' }, { id: 'r2', name: 'Core' }],
      week: { '6': ['r1', 'r2'], '0': ['gone'], '1': [] },
      dayPlan: { '2026-10-13': ['r2'], '2026-10-14': ['rest'] },
    }
    const plan = plannedDays(state, '2026-10-10') // a Saturday
    expect(plan['2026-10-10']).toBe('Push + Core')
    expect(plan['2026-10-11']).toBeUndefined() // a routine that no longer exists
    expect(plan['2026-10-12']).toBeUndefined()
    expect(plan['2026-10-13']).toBe('Core')
    expect(plan['2026-10-14']).toBe('rest')
  })
})
