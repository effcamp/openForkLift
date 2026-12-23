// What two devices change while they are apart, field by field of the profile: whatever they did to different things stays,
// and of the same thing the later. The rule itself is in edit-list.test.ts, and what the store makes of it in the simulator.
import { describe, expect, it } from 'vitest'
import { withDayNote, dayNoteOf } from '@forklift/core/day-notes'
import { withNoDumbbells, ownsNoDumbbells } from '@forklift/core/dumbbells'
import { SYNCED, isMapped } from '@forklift/core/synced'
import { meet } from '../test/utils/two-devices.js'
import { cardioGoalsOf, withCardioGoals } from './cardio-goals.ts'
import { editCompletedSession, saveWorkoutEdit } from './session-edit.ts'

describe.each(Object.keys(SYNCED).filter(field => isMapped(SYNCED[field])))('the map %s', map => {
  const base = { unit: 'kg', [map]: { a: { v: 'old' }, b: { v: 'old' } } }
  it('is told key by key: two devices that changed another one each keep both', () => {
    const out = meet(base, [20, S => (S[map].a = { v: 'new' })], [30, S => (S[map].c = { v: 'more' })])
    expect(out[map]).toEqual({ a: { v: 'new' }, b: { v: 'old' }, c: { v: 'more' } })
  })
  it('of one key the later stands, also one that is gone', () => {
    const set = S => (S[map].a = { v: 'new' })
    const remove = S => delete S[map].a
    expect(meet(base, [20, set], [30, remove])[map]).toEqual({ b: { v: 'old' } })
    expect(meet(base, [30, set], [20, remove])[map]).toEqual({ a: { v: 'new' }, b: { v: 'old' } })
  })
  it('is not dropped by a copy that never had it', () => {
    const out = meet({ unit: 'kg' }, [20, S => (S[map] = { a: { v: 'new' } })], [30, S => (S.restSec = 60)])
    expect(out).toMatchObject({ [map]: { a: { v: 'new' } }, restSec: 60 })
  })
})

describe('a setting', () => {
  it('stands beside another one that was changed later, and the later change of it stands, also when it was taken off', () => {
    const base = { unit: 'kg', restSec: 90 }
    const bars = { kg: { 'olympic barbell': 15 } }
    expect(meet(base, [20, S => (S.barDefaults = bars)], [30, S => (S.restSec = 120)])).toMatchObject({
      barDefaults: bars,
      restSec: 120
    })
    const had = { ...base, barDefaults: bars }
    const change = S => (S.barDefaults = { kg: { barbell: 20 } })
    expect(meet(had, [20, change], [30, S => delete S.barDefaults]).barDefaults).toBeUndefined()
    expect(meet(had, [30, change], [20, S => delete S.barDefaults]).barDefaults).toEqual({ kg: { barbell: 20 } })
  })
  it('the colour of your own is kept when another is picked later elsewhere', () => {
    const own = S => Object.assign(S, { accent: 'custom', accentCustom: '#3366ff' })
    expect(meet({ unit: 'kg' }, [20, own], [30, S => (S.accent = 'sky')])).toMatchObject({
      accent: 'sky',
      accentCustom: '#3366ff'
    })
  })
  it('the minutes of cardio changed by an older app keep the goals a newer one added', () => {
    const add = S => withCardioGoals(S, [...cardioGoalsOf(S), { kind: 'swim', unit: 'km', v: 2 }])
    const out = meet({ unit: 'kg', cardioGoal: 150 }, [20, add], [30, S => (S.cardioGoal = 300)])
    expect(cardioGoalsOf(out)).toEqual([
      { kind: 'any', unit: 'min', v: 300 },
      { kind: 'swim', unit: 'km', v: 2 }
    ])
  })
  it('owning no dumbbells is beside the lists of them', () => {
    const base = { unit: 'kg', dumbbells: { kg: { weights: [10], _ts: 1 } } }
    const none = on => S => (S.dumbbells = withNoDumbbells(S, on, 5))
    const out = meet(base, [20, none(true)], [30, none(false)])
    expect(ownsNoDumbbells(out)).toBe(false)
    expect(out.dumbbells.kg.weights).toEqual([10])
  })
})

describe('a note of a day', () => {
  const D = '2026-10-01'
  const note = n => S => (S.dayNotes = withDayNote(S.dayNotes, D, n, 5))
  it('that was removed stays so, unless one was written later', () => {
    const base = { unit: 'kg', dayNotes: withDayNote({}, D, { tag: 'sick' }, 1) }
    expect(dayNoteOf(meet(base, [30, note(null)], [20, note({ text: 'flu' })]), D)).toBeNull()
    expect(dayNoteOf(meet(base, [20, note(null)], [30, note({ text: 'flu' })]), D)).toMatchObject({ text: 'flu' })
  })
})

describe('the lists', () => {
  const entry = w => ({ id: '0025', sets: [{ w, r: 5, done: true }] })
  const workout = (over = {}) => ({ id: 'w1', d: '2026-09-01', start: 1000, end: 2000, entries: [entry(40)], ...over })
  const routine = id => ({ id, name: id, ex: [] })

  it('an edited workout is still the one it was, also from before workouts had ids', () => {
    for (const w of [workout(), workout({ id: undefined })]) {
      const edit = S => {
        editCompletedSession(S, S.workouts[0])
        S.active.entries[0].sets[0].w = 50
        saveWorkoutEdit(S)
      }
      const base = { unit: 'kg', workouts: [w], exWeights: {} }
      const out = meet(base, [20, edit], [30, S => (S.bodyweight = [{ d: '2026-09-02', w: 80, t: 5 }])])
      expect(out.workouts.map(x => x.entries[0].sets[0].w)).toEqual([50])
      expect(out.bodyweight).toHaveLength(1)
    }
  })
  it('what is new in a routine is kept beside a workout logged elsewhere', () => {
    const base = { unit: 'kg', routines: [{ ...routine('r1'), ex: [{ id: '0025', sets: 3, reps: 8 }] }], workouts: [] }
    const out = meet(base, [20, S => (S.routines[0].ex[0].tempo = '3-1-1-0')], [30, S => S.workouts.push(workout())])
    expect(out.routines[0].ex[0].tempo).toBe('3-1-1-0')
    expect(out.workouts).toHaveLength(1)
  })
  it('the order of the routines is one of its own: the last that was chosen, whatever else was edited', () => {
    const base = { unit: 'kg', routines: ['a', 'b', 'c'].map(routine) }
    const order = ids => S =>
      (S.routines = ids.split('').map(id => S.routines.find(r => r.id === id)))
    const ids = S => S.routines.map(r => r.id).join('')
    expect(ids(meet(base, [20, order('cab')], [30, S => (S.restSec = 45)]))).toBe('cab')
    const out = meet(base, [20, order('cab')], [30, S => (S.routines[1].name = 'Pull')])
    expect(ids(out)).toBe('cab')
    expect(out.routines[2].name).toBe('Pull')
  })
  it('one that was removed stays removed, and one that was edited after that is back', () => {
    const base = { unit: 'kg', workouts: [workout(), workout({ id: 'w2', start: 5000 })] }
    const remove = S => S.workouts.shift()
    const edit = S => (S.workouts[0].note = 'x')
    expect(meet(base, [30, remove], [20, edit]).workouts.map(w => w.id)).toEqual(['w2'])
    expect(meet(base, [20, remove], [30, edit]).workouts.map(w => w.id)).toEqual(['w1', 'w2'])
  })
})
