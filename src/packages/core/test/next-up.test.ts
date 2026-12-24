import { describe, expect, it } from 'vitest'
import { nextUp, todaysRoutineIds } from '../next-up.ts'
import { startPass } from '../rotation.ts'
import type { State, Workout } from '../model.ts'

const TODAY = '2026-09-10' // a Thursday
const FRI = '2026-09-11'
const SAT = '2026-09-12'
const at = (d: string, h = 18) => Date.parse(`${d}T${String(h).padStart(2, '0')}:00:00`)
const NOW = at(TODAY, 8)
const profile = (over: Record<string, unknown> = {}): State => {
  const s: unknown = {
    routines: ['a', 'b', 'c', 'own'].map(id => ({ id, name: id.toUpperCase(), ex: [] })),
    workouts: [],
    week: {},
    dayPlan: {},
    ...over
  }
  return s as State
}
/** Your own loop, started a week before. */
const loop = (over: Record<string, unknown> = {}, sequence = ['a', 'b']): State => {
  const s = profile({ scheduleMode: 'rotation', rotation: { id: 'r1', sequence, label: '' }, ...over })
  if (!over.queue) startPass(s, '2026-09-03', at('2026-09-03', 8))
  return s
}
const coach = (over: Record<string, unknown> = {}): State =>
  profile({ queue: { ids: ['a', 'b'], since: at('2026-09-07', 0), startsOn: '2026-09-07', label: 'W1' }, ...over })
const logged = (id: string, d: string, h = 18): Workout => ({
  id: id + d + h,
  d,
  start: at(d, h),
  end: at(d, h + 1),
  routineIds: [id],
  name: id.toUpperCase(),
  entries: []
})
const running = (id: string | null, over = {}) => ({
  id: 'x',
  name: 'X',
  start: NOW,
  entries: [],
  routineIds: id ? [id] : [],
  ...over
})
const next = (s: State) => {
  const n = nextUp(s, TODAY, at(TODAY, 20))
  return n && [n.ids.join('+'), n.iso].filter(Boolean).join(' ')
}

describe('next up in a loop', () => {
  it('nothing planned: the one after today’s, without a day, also round the end of the loop', () => {
    expect(next(loop())).toBe('b')
    expect(next(loop({ workouts: [logged('a', '2026-09-08')] }))).toBe('a')
    expect(next(loop({}, ['a']))).toBe('a')
  })

  it('on a day off the session that would have been today’s', () => {
    expect(next(loop({ dayPlan: { [TODAY]: 'rest' } }))).toBe('a')
  })

  it('a planned day comes before what is open, with its day', () => {
    expect(next(loop({ dayPlan: { [TODAY]: 'rest', [SAT]: 'b' } }))).toBe(`b ${SAT}`)
    expect(next(loop({ dayPlan: { [SAT]: 'b' } }))).toBe(`b ${SAT}`)
  })

  it('a fixed weekday beside the loop does not come before what the loop has open', () => {
    expect(next(loop({ week: { 6: ['own'] } }))).toBe('b')
    const queue = { ids: ['b'], since: at('2026-09-09', 20), startsOn: SAT, label: '', rotationId: 'r1' }
    expect(next(loop({ week: { 6: ['own'] }, queue }, ['a', 'rest', 'b']))).toBe(`b+own ${SAT}`)
  })

  it('a plan more than a week out only when the loop has nothing open', () => {
    const far = '2026-09-21'
    expect(next(loop({ dayPlan: { [far]: 'b' } }, ['a', 'b', 'c']))).toBe('c')
    expect(next(loop({ dayPlan: { [TODAY]: 'rest', [far]: 'a', '2026-09-22': 'b' } }))).toBe(`a ${far}`)
  })

  it('a rest day of the loop itself: the day it goes on', () => {
    const seq = ['a', 'rest', 'b']
    expect(next(loop({}, seq))).toBe(`b ${SAT}`)
    const resting = loop(
      {
        rotation: { id: 'r1', sequence: seq, label: '', at: 2 },
        queue: { ids: ['b'], since: at('2026-09-09', 20), startsOn: FRI, label: '', rotationId: 'r1' },
        workouts: [logged('a', '2026-09-09')]
      },
      seq
    )
    expect(next(resting)).toBe(`b ${FRI}`)
  })

  it('that day set to rest or its session planned elsewhere: goes on looking', () => {
    const seq = ['a', 'rest', 'b']
    const waits = (dayPlan: Record<string, string>) =>
      loop(
        {
          rotation: { id: 'r1', sequence: seq, label: '', at: 2 },
          queue: { ids: ['b'], since: at('2026-09-09', 20), startsOn: FRI, label: '', rotationId: 'r1' },
          workouts: [logged('a', '2026-09-09')],
          dayPlan
        },
        seq
      )
    expect(next(waits({ [FRI]: 'rest' }))).toBe('b')
    expect(next(waits({ [SAT]: 'b' }))).toBe(`b ${SAT}`)
  })

  it('a fixed weekday of its own comes first while the loop waits', () => {
    expect(next(loop({ week: { 5: ['own'] } }, ['a', 'rest', 'rest', 'b']))).toBe(`own ${FRI}`)
  })

  it('leaves the profile as it was', () => {
    const s = loop({}, ['a', 'rest', 'b'])
    const was = structuredClone(s)
    nextUp(s, TODAY, NOW)
    expect(s).toEqual(was)
  })
})

describe('today in a loop', () => {
  it('has one session of it: trained, the next one is next up', () => {
    const s = loop({ workouts: [logged('a', TODAY)] })
    expect(todaysRoutineIds(loop(), TODAY)).toEqual(['a'])
    expect(todaysRoutineIds(s, TODAY)).toEqual([])
    expect(next(s)).toBe('b')
  })

  it('keeps its own routine beside the loop, and what was set for today', () => {
    const workouts = [logged('a', TODAY)]
    expect(todaysRoutineIds(loop({ workouts, week: { 4: ['own'] } }), TODAY)).toEqual(['own'])
    expect(todaysRoutineIds(loop({ workouts, dayPlan: { [TODAY]: 'b' } }), TODAY)).toEqual(['b'])
  })

  it('is still to do after a freestyle workout, or one from before the loop was started over', () => {
    expect(todaysRoutineIds(loop({ workouts: [{ ...logged('a', TODAY), routineIds: [] }] }), TODAY)).toEqual(['a'])
    const again = { ids: ['a', 'b'], since: at(TODAY, 19), startsOn: TODAY, label: '', rotationId: 'r1', strict: true }
    expect(todaysRoutineIds(loop({ workouts: [logged('a', TODAY)], queue: again }), TODAY)).toEqual(['a'])
  })

  it('leaves out the loop’s own routines on the weekdays from before it', () => {
    const week = { 4: ['b'], 5: ['b'] }
    const closed = loop({
      week,
      workouts: [logged('a', '2026-09-08'), logged('b', TODAY)],
      queue: { ids: ['a', 'b'], since: at(TODAY, 19), startsOn: FRI, label: '', rotationId: 'r1' }
    })
    expect(todaysRoutineIds(closed, TODAY)).toEqual([])
    expect(next(closed)).toBe('a')
    expect(next(loop({ week, workouts: [logged('a', '2026-09-08')], active: running('b') }))).toBe('a')
    const queue = { ids: ['b'], since: NOW, startsOn: SAT, label: '', rotationId: 'r1' }
    expect(todaysRoutineIds(loop({ week, queue }, ['a', 'rest', 'b']), TODAY)).toEqual([])
    expect(next(loop({ week, queue }, ['a', 'rest', 'b']))).toBe(`b ${SAT}`)
  })

  it('is trained too with a later part of the loop', () => {
    expect(todaysRoutineIds(loop({ workouts: [logged('c', TODAY)] }, ['a', 'b', 'rest', 'c']), TODAY)).toEqual([])
  })
})

describe('next up in a coach’s week', () => {
  it('goes by its order, and names the day a coming week starts', () => {
    expect(next(coach())).toBe('b')
    expect(next(coach({ workouts: [logged('a', TODAY)] }))).toBe('b')
    const queue = { ids: ['a', 'b'], since: NOW, startsOn: '2026-09-14', label: 'W2' }
    expect(next(coach({ queue }))).toBe('a 2026-09-14')
    expect(next(coach({ queue: { ...queue, startsOn: '2026-09-21' } }))).toBe('a 2026-09-21')
    expect(next(coach({ queue, week: { 6: ['own'] } }))).toBe(`own ${SAT}`)
    expect(next(coach({ queue, dayPlan: { '2026-09-14': 'rest' } }))).toBe('a')
  })

  it('its last session done today is done, also with that routine on today’s weekday', () => {
    const workouts = [logged('a', '2026-09-08'), logged('b', TODAY)]
    expect(todaysRoutineIds(coach({ workouts, week: { 4: ['b'] } }), TODAY)).toEqual([])
  })

  it('has only your own days once the week is done', () => {
    const workouts = [logged('a', '2026-09-08'), logged('b', '2026-09-09')]
    expect(next(coach({ workouts, week: { 6: ['own'] } }))).toBe(`own ${SAT}`)
  })

  it('has none once the week is done', () => {
    expect(next(coach({ workouts: [logged('a', '2026-09-08'), logged('b', '2026-09-09')] }))).toBeNull()
  })
})

describe('next up on fixed weekdays', () => {
  it('is the next planned day, the same weekday in a week included', () => {
    expect(next(profile({ week: { 4: ['a'], 6: ['b', 'own'] } }))).toBe(`b+own ${SAT}`)
    expect(next(profile({ week: { 4: ['a'] } }))).toBe('a 2026-09-17')
    expect(next(profile({ week: { 5: ['a'], 6: ['b'] }, dayPlan: { [FRI]: 'rest' } }))).toBe(`b ${SAT}`)
  })

  it('is nothing without a plan', () => {
    expect(next(profile())).toBeNull()
  })
})

describe('next up while a workout runs', () => {
  it('is what comes after that one', () => {
    expect(next(loop({ active: running('a') }))).toBe('b')
    expect(next(profile({ week: { 4: ['a'], 6: ['b'] }, active: running('a') }))).toBe(`b ${SAT}`)
  })

  it('counts from its own start: a plan made while it runs is still to come', () => {
    const over = { dayPlan: { [SAT]: 'a' }, planSince: { [`${SAT}:a`]: at(TODAY, 19) } }
    expect(next(loop({ ...over, active: running('a', { d: TODAY, start: at(TODAY, 18) }) }))).toBe(`a ${SAT}`)
  })

  it('is what is left of today first', () => {
    expect(next(loop({ active: running(null) }))).toBe(`a ${TODAY}`)
    expect(next(profile({ week: { 4: ['a', 'own'] }, active: running('a') }))).toBe(`own ${TODAY}`)
    expect(next(profile({ week: { 4: ['a'] }, active: running('a', { editingWorkoutId: 'w' }) }))).toBe(`a ${TODAY}`)
  })
})
