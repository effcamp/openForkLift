import { describe, expect, it } from 'vitest'
import { hasOpenSets } from '@forklift/core/cut-sets'
import { buildCompletedWorkout } from '@forklift/core/finish-workout'
import { swapActiveExercise } from './active-exercise-swap.ts'

const entry = (id, { sg, done = false, target, sets } = {}) => ({
  id,
  ...(sg ? { sg } : {}),
  target: target || { mode: 'reps', sets: 1, reps: 5, weight: 40 },
  sets: sets || [{ w: 40, r: 5, done }]
})

const replacement = () => entry('incline', {
  target: { mode: 'reps', sets: 2, reps: 8, weight: 32.5, note: 'Keep elbows tucked.', intensifier: { type: 'dropset', count: 1, pct: 20 } },
  sets: [{ w: 32.5, r: 8, done: false }, { w: 32.5, r: 8, done: false }]
})

describe('safe active exercise swap', () => {
  it('a set ticked on one side only is logged too: it stays, and the rest is cut', () => {
    const side = done => ({ w: 20, r: 5, done })
    const row = L => ({ w: 20, r: 10, done: false, sides: { L: side(L), R: side(false) } })
    const active = { cur: 0, entries: [entry('split', { sets: [row(true), row(false)] })] }
    expect(swapActiveExercise(active, 0, replacement())).toMatchObject({ needsConfirmation: true })
    swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true })
    expect(active.entries.map(e => e.id)).toEqual(['split', 'incline'])
    const saved = buildCompletedWorkout({ id: 'w', d: '2026-12-22', start: 1, entries: active.entries }, { end: 2 })
    expect(saved.entries[0]).toMatchObject({ id: 'split', sets: [{ sides: { L: { r: 5, done: true } } }] })
  })

  it('replaces only the selected duplicate occurrence and preserves its group and replacement metadata', () => {
    const first = entry('bench', { sg: 'pair' })
    const selected = entry('bench', { sg: 'pair' })
    selected.occurrenceId = 'bench#2'
    selected.provenance = { routineIndex: 4 }
    const unrelated = entry('row')
    const active = { cur: 1, entries: [first, selected, unrelated] }
    const next = replacement()

    expect(swapActiveExercise(active, 1, next)).toEqual({ inserted: false, index: 1 })
    expect(active.entries.map(value => value.id)).toEqual(['bench', 'incline', 'row'])
    expect(active.entries[0]).toBe(first)
    expect(active.entries[2]).toBe(unrelated)
    expect(active.entries[1]).toEqual({
      ...next,
      occurrenceId: 'bench#2',
      provenance: { routineIndex: 4 },
      sg: 'pair'
    })
    expect(active.cur).toBe(1)
  })

  it('fails closed before a logged standalone occurrence is explicitly confirmed', () => {
    const logged = entry('bench', { sets: [{ w: 42.5, r: 7, done: true, rir: 1 }] })
    const active = { cur: 0, entries: [logged, entry('row')] }

    expect(swapActiveExercise(active, 0, replacement())).toEqual({ needsConfirmation: true, grouped: false, index: 0 })
    expect(active.entries).toEqual([logged, active.entries[1]])
    expect(active.cur).toBe(0)
  })

  it('preserves a confirmed logged occurrence and inserts the replacement after it', () => {
    const logged = entry('bench', { sets: [{ w: 42.5, r: 7, done: true, rir: 1 }] })
    const unrelated = entry('row')
    const active = { cur: 0, entries: [logged, unrelated] }

    expect(swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true })).toEqual({ inserted: true, index: 1 })
    expect(active.entries[0]).toBe(logged)
    expect(active.entries[0].sets[0]).toEqual({ w: 42.5, r: 7, done: true, rir: 1 })
    expect(active.entries[1].id).toBe('incline')
    expect(active.entries[2]).toBe(unrelated)
    expect(active.cur).toBe(1)
  })

  it('cuts the open sets of an exercise it was swapped away from, as Skip does', () => {
    const rows = [{ w: 40, r: 5, done: true }, { w: 40, r: 5, done: false }, { w: 40, r: 5, done: false }]
    const active = { cur: 0, entries: [entry('bench', { target: { mode: 'reps', sets: 3, reps: 5, weight: 40 }, sets: rows })] }

    swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true })
    expect(active.entries[0].sets).toEqual(rows) // still there, for whoever brings it back
    expect(hasOpenSets(active.entries[0])).toBe(false)
    const [saved] = buildCompletedWorkout(active).entries
    expect(saved).toMatchObject({ id: 'bench', cut: 2, sets: [{ w: 40, r: 5, done: true }] })
  })

  it('leaves an exercise that was done in full as it is', () => {
    const active = { cur: 0, entries: [entry('bench', { done: true })] }
    swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true })
    expect(active.entries[0]).not.toHaveProperty('skipped')
  })

  it('requires an explicit grouped disposition before changing a logged group member', () => {
    const active = { cur: 0, entries: [entry('bench', { sg: 'pair', done: true }), entry('row', { sg: 'pair' }), entry('curl')] }
    const before = [...active.entries]

    expect(swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true }))
      .toEqual({ needsConfirmation: true, grouped: true, index: 0 })
    expect(active.entries).toEqual(before)
  })

  it.each([
    ['keep', ['bench', 'incline', 'row', 'curl'], ['pair', 'pair', 'pair', undefined], 1],
    ['detach', ['bench', 'row', 'incline', 'curl'], ['pair', 'pair', undefined, undefined], 2]
  ])('%s confirmation preserves logged group data and unrelated entries', (groupDisposition, ids, groups, cursor) => {
    const logged = entry('bench', { sg: 'pair', sets: [{ w: 45, r: 6, done: true }] })
    const partner = entry('row', { sg: 'pair' })
    const unrelated = entry('curl')
    const active = { cur: 0, entries: [logged, partner, unrelated] }

    expect(swapActiveExercise(active, 0, replacement(), { loggedConfirmed: true, groupDisposition }))
      .toEqual({ inserted: true, index: cursor })
    expect(active.entries.map(value => value.id)).toEqual(ids)
    expect(active.entries.map(value => value.sg)).toEqual(groups)
    expect(active.entries[0]).toBe(logged)
    expect(active.entries.includes(partner)).toBe(true)
    expect(active.entries.at(-1)).toBe(unrelated)
    expect(active.cur).toBe(cursor)
  })
})
