// Which exercise of its routine a running session's exercise is, however it was moved, swapped or added since (#573).
import { describe, expect, it } from 'vitest'
import { buildCompletedWorkout } from '../finish-workout.ts'
import type { Entry, Routine, RoutineSlot, State } from '../model.ts'
import { routineSlotIndex, updateRoutineFromEntry } from '../routines.ts'
import { buildSessionEntries } from '../session-start.ts'

const [BENCH, ROW, WALK] = ['0025', '0027', '3666'] as const
const S = { unit: 'kg', workouts: [], routines: [], customEx: [] } as unknown as State
const walk = (note: string): RoutineSlot => ({ id: WALK, sets: 1, mode: 'cardio', min: 5, speed: 5, note })
const lift = (id: string): RoutineSlot => ({ id, sets: 2, mode: 'reps', reps: 5, weight: 60 })
const routineOf = (...ex: RoutineSlot[]): Routine => ({ id: 'A', name: 'Push', ex })
const start = (routine: Routine): Entry[] =>
  buildSessionEntries(S, routine).map(entry => ({ ...entry, rid: routine.id }))
const slots = (routine: Routine, entries: Entry[]) => entries.map((_, i) => routineSlotIndex(routine, entries, i))
const before = (entries: Entry[]): Entry[] => entries.map(({ place: _place, ...entry }) => entry as Entry)

describe('the place of an exercise in its routine', () => {
  const routine = routineOf(walk('Warm up'), lift(BENCH), walk('Cool down'))

  it('stays the same when it is moved past its twin', () => {
    const [first, bench, last] = start(routine) as [Entry, Entry, Entry]
    expect(slots(routine, [first, bench, last])).toEqual([0, 1, 2])
    expect(slots(routine, [last, first, bench])).toEqual([2, 0, 1])
    expect(slots(routine, [bench, last])).toEqual([1, 2])
  })

  it('takes "Update routine" to the slot it came from', () => {
    const target = structuredClone(routine)
    const [first, bench, last] = start(target) as [Entry, Entry, Entry]
    last.target = { ...last.target, note: 'Slowly' }
    updateRoutineFromEntry(target, [last, first, bench], 0)
    expect(target.ex.map(slot => slot.note)).toEqual(['Warm up', undefined, 'Slowly'])
  })

  it('is found again when the routine was changed during the workout', () => {
    const [first, bench, last] = start(routine) as [Entry, Entry, Entry]
    const edited = routineOf(lift(ROW), ...routine.ex)
    expect(slots(edited, [last, bench, first])).toEqual([3, 2, 1])
    // With one of the two gone, the one that is left could be either.
    expect(slots(routineOf(...routine.ex.slice(1)), [last, bench, first])).toEqual([-1, 0, -1])
  })

  it('is no other exercise’s once it was swapped, until it is swapped back', () => {
    const both = routineOf(lift(BENCH), lift(ROW))
    const [bench, row] = start(both) as [Entry, Entry]
    const swapped = { ...bench, id: ROW }
    expect(slots(both, [swapped, row])).toEqual([-1, 1])
    expect(slots(both, [{ ...swapped, id: BENCH }, row])).toEqual([0, 1])
  })

  it('is none for one that was added today', () => {
    const [first, bench, last] = start(routine) as [Entry, Entry, Entry]
    const added: Entry = { ...first, place: null, addedInSession: true }
    expect(slots(routine, [added, first, bench, last])).toEqual([-1, 0, 1, 2])
  })

  it('goes by the order in a workout that was running when the app was updated', () => {
    expect(slots(routine, before(start(routine)))).toEqual([0, 1, 2])
  })

  it('stays out of the saved workout', () => {
    const entries = start(routine).map(entry => ({ ...entry, sets: entry.sets.map(row => ({ ...row, done: true })) }))
    expect(entries[2]?.place).toEqual({ id: WALK, nth: 1, of: 2 })
    const saved = buildCompletedWorkout({ id: 'w', d: '2026-12-01', start: 1, entries })
    expect(saved.entries).toHaveLength(3)
    expect(JSON.stringify(saved)).not.toContain('"place"')
  })
})
