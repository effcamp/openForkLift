import { describe, expect, it } from 'vitest'
import { dayOf } from '@forklift/core/time'
import type { State } from '@forklift/core/model'
import {
  activitiesOf,
  activityStimuli,
  mergeHealthActivities,
  readActivity,
  walkId,
  withActivity
} from './activities.ts'
import { cardioWeekTotals } from './cardio-goals.ts'
import { healthRecords } from './health-connect.ts'
import { checkProfile } from './saved-data.ts'
import { addWalk, askAgain, refuseWalk, waitingWalks, walksFromHealth, type Walk } from './walks.ts'

const MIN = 60e3
const NOW = new Date(2026, 10, 12, 20, 0).getTime() // a Thursday
const at = (h: number, m = 0, day = 12) => new Date(2026, 10, day, h, m).getTime()
const rec = (start: number, min: number, more: object = {}) => ({
  id: 'r' + start,
  sport: 'walk',
  title: 'Walk',
  start,
  end: start + min * MIN,
  origin: 'com.watch.app',
  ...more
})
const walk = (start: number, min: number, more: Partial<Walk> = {}): Walk => ({
  start,
  end: start + min * MIN,
  d: dayOf(start),
  origin: 'com.watch.app',
  title: 'Walk',
  ...more
})
type S = Partial<State>
const empty = (): S => ({ workouts: [], activities: {} })
const waiting = (S: S, records: unknown[]) => waitingWalks(S, walksFromHealth(records, NOW), NOW).map(w => w.start)

describe('which walks are offered', () => {
  it('takes walks of ten minutes and more from the last week, newest first', () => {
    const records = [
      rec(at(8), 34),
      rec(at(12), 10),
      rec(at(13), 9),
      rec(at(9, 0, 4), 40), // eight days ago
      rec(at(9, 0, 7), 40),
      rec(at(19, 50), 30), // not over yet
      rec(at(15), 30, { sport: 'run' }),
      null
    ]
    expect(walksFromHealth(records, NOW).map(w => w.start)).toEqual([at(12), at(8), at(9, 0, 7)])
  })

  it('leaves out what ForkLift wrote itself', () => {
    expect(walksFromHealth([rec(at(8), 34, { origin: 'io.github.effcamp.forklift' })], NOW)).toEqual([])
    expect(walksFromHealth([rec(at(8), 34, { clientId: 'opengym-w1' })], NOW)).toEqual([])
  })

  it('asks once about a walk two apps saved, about the longer one', () => {
    const found = walksFromHealth([rec(at(8), 30), rec(at(7, 58), 36, { origin: 'com.other.app' })], NOW)
    expect(found.map(w => w.origin)).toEqual(['com.other.app'])
  })

  it('leaves out one over a workout logged here, or over the one that runs', () => {
    const logged = { id: 'w', d: '2026-11-12', start: at(8, 20), end: at(9), entries: [] }
    expect(waiting({ ...empty(), workouts: [logged] }, [rec(at(8), 34), rec(at(12), 20)])).toEqual([at(12)])
    expect(
      waiting({ ...empty(), active: { start: at(12, 5), entries: [] } } as unknown as S, [
        rec(at(8), 34),
        rec(at(12), 20)
      ])
    ).toEqual([at(8)])
  })

  it('offers the walk to the gym, which ends when the workout has begun', () => {
    const logged = { id: 'w', d: '2026-11-12', start: at(8, 32), end: at(9, 30), entries: [] }
    expect(waiting({ ...empty(), workouts: [logged] }, [rec(at(8), 34)])).toEqual([at(8)])
    expect(waiting({ ...empty(), workouts: [{ ...logged, start: at(8, 28) }] }, [rec(at(8), 34)])).toEqual([])
  })

  it('is not put off by an old workout that is open to edit or to fill in', () => {
    for (const how of [{ editingWorkoutId: 'w' }, { backfill: { min: 60 } }]) {
      const S = { ...empty(), active: { start: at(7, 0, 11), entries: [], ...how } } as unknown as S
      expect(waiting(S, [rec(at(8), 34)])).toEqual([at(8)])
    }
  })

  it('takes the day from where it was walked', () => {
    expect(walksFromHealth([rec(at(8), 34, { d: '2026-11-11' })], NOW)[0]?.d).toBe('2026-11-11')
    expect(walksFromHealth([rec(at(8), 34, { d: 'x' })], NOW)[0]?.d).toBe('2026-11-12')
  })

  it('leaves out one over another activity in the log', () => {
    const S = { ...empty(), activities: { a: { d: '2026-11-12', sport: 'hike', min: 60, at: at(8), src: 'hc' } } } as S
    expect(waiting(S, [rec(at(8, 10), 34)])).toEqual([])
  })

  it('goes away after a week without an answer', () => {
    const walks = walksFromHealth([rec(at(8), 34)], NOW)
    expect(waitingWalks(empty(), walks, NOW)).toHaveLength(1)
    expect(waitingWalks(empty(), walks, at(9, 0, 19))).toEqual([])
  })
})

describe('the answer', () => {
  it('adds it as an activity with what the watch measured', () => {
    const S = empty()
    addWalk(S, walk(at(8), 34, { km: 2.43, kcal: 121 }), NOW)
    expect(activitiesOf(S)).toEqual([
      {
        id: walkId(at(8)),
        d: '2026-11-12',
        sport: 'walk',
        min: 34,
        km: 2.43,
        at: at(8),
        title: 'Walk',
        kcal: 121,
        src: 'hc',
        _ts: NOW
      }
    ])
  })

  it('leaves calories nobody measured out, instead of 0', () => {
    const S = empty()
    addWalk(S, walk(at(8), 34), NOW)
    expect(activitiesOf(S)[0]).not.toHaveProperty('kcal')
    expect(activitiesOf(S)[0]).not.toHaveProperty('kcalWithRest')
  })

  it.each([
    ['added', addWalk],
    ['refused', refuseWalk]
  ])('never asks again about one that was %s, also when the watch app wrote it anew', (_, answer) => {
    const S = empty()
    answer(S, walk(at(8), 34), NOW)
    expect(waiting(S, [rec(at(8), 34)])).toEqual([])
    expect(waiting(S, [rec(at(8), 50, { id: 'new' })])).toEqual([])
    expect(waiting(S, [rec(at(8, 3), 40, { id: 'newer' })])).toEqual([])
    expect(waiting(S, [rec(at(12), 34)])).toEqual([at(12)])
  })

  it('shows a refused one nowhere', () => {
    const S = empty()
    refuseWalk(S, walk(at(8), 34), NOW)
    expect(activitiesOf(S)).toEqual([])
  })

  it('does not offer one again that was added and then removed', () => {
    const S = empty()
    addWalk(S, walk(at(8), 34), NOW)
    S.activities = withActivity(S.activities, walkId(at(8)), null, NOW + 1)
    expect(activitiesOf(S)).toEqual([])
    expect(waiting(S, [rec(at(8, 2), 34)])).toEqual([])
  })

  it('does not offer one again that was made a hike and then removed', () => {
    const S = empty()
    const id = walkId(at(8))
    addWalk(S, walk(at(8), 34), NOW)
    S.activities = withActivity(S.activities, id, { ...activitiesOf(S)[0], sport: 'hike' }, NOW + 1)
    S.activities = withActivity(S.activities, id, null, NOW + 2)
    expect(waiting(S, [rec(at(8, 2), 34)])).toEqual([])
  })

  it('waits again once the answer is taken back', () => {
    for (const answer of [addWalk, refuseWalk]) {
      const S = empty()
      answer(S, walk(at(8), 34), NOW)
      askAgain(S, walk(at(8), 34), NOW + 1)
      expect(activitiesOf(S)).toEqual([])
      expect(waiting(S, [rec(at(8), 34)])).toEqual([at(8)])
    }
  })
})

describe('an added walk', () => {
  it('counts once in the cardio week, also when read again or added on two phones', () => {
    const S = empty()
    addWalk(S, walk(at(8), 34, { km: 2.4 }), NOW)
    addWalk(S, walk(at(8), 34, { km: 2.4 }), NOW + 5) // the other phone, whose Health Connect has its own id for it
    mergeHealthActivities(S, [rec(at(8), 34)], { src: 'hc', now: NOW })
    const by = cardioWeekTotals(S, { weeks: 1, today: '2026-11-12' })[0]?.by
    expect(by?.walk).toEqual({ min: 34, km: 2.4, n: 1 })
    expect(by?.any).toEqual({ min: 34, km: 2.4, n: 1 })
  })

  it('counts once when another app calls it a hike later', () => {
    const S = empty()
    addWalk(S, walk(at(8), 60), NOW)
    expect(mergeHealthActivities(S, [rec(at(8, 1), 58, { sport: 'hike' })], { src: 'hc', now: NOW })).toEqual([])
    expect(mergeHealthActivities(S, [rec(at(9), 40, { sport: 'hike' })], { src: 'hc', now: NOW })).toHaveLength(1)
    expect(cardioWeekTotals(S, { weeks: 1, today: '2026-11-12' })[0]?.by.any).toMatchObject({ min: 100, n: 2 })
  })

  it('counts once when two phones added it with another start', () => {
    const S = empty()
    addWalk(S, walk(at(8), 34), NOW)
    addWalk(S, walk(at(7, 58), 37), NOW)
    addWalk(S, walk(at(8, 36), 20), NOW) // the next one
    expect(cardioWeekTotals(S, { weeks: 1, today: '2026-11-12' })[0]?.by.walk).toMatchObject({ min: 57, n: 2 })
    expect(activitiesOf(S).map(a => a.at)).toEqual([at(8, 36), at(7, 58)])
  })

  it('tires no muscle', () => {
    const S = empty()
    addWalk(S, walk(at(8), 180), NOW)
    expect(activityStimuli(S, NOW)).toEqual([])
  })

  it('is never written to Health Connect, where it came from', () => {
    const S = empty()
    addWalk(S, walk(at(8), 34), NOW)
    expect(healthRecords(S as State, { nameOf: e => e.id, kcal: true, now: NOW })).toEqual({
      sessions: [],
      weights: []
    })
  })
})

describe('an app from before walks', () => {
  // What v1.4.x reads an entry with: no 'walk', no calories.
  const SPORTS = [
    'run',
    'ride',
    'swim',
    'hike',
    'row',
    'ski',
    'football',
    'racket',
    'ball',
    'climb',
    'fight',
    'yoga',
    'dance',
    'other'
  ]
  const oldRead = (e: Record<string, unknown>) =>
    typeof e.d === 'string' && Number(e.min) >= 1
      ? { d: e.d, sport: SPORTS.includes(String(e.sport)) ? e.sport : 'other', min: e.min }
      : null
  // And how it adds what its own health read finds: only under ids that are not there, the rest as it is.
  const oldMerge = (map: Record<string, unknown>, id: string, e: unknown) => {
    if (!Object.hasOwn(map, id)) map[id] = e
  }

  it('shows an added one as other sport and an answer not at all, and keeps both as they are', () => {
    const S = empty()
    addWalk(S, walk(at(8), 34, { kcal: 121 }), NOW)
    refuseWalk(S, walk(at(12), 20), NOW)
    const map = S.activities as Record<string, Record<string, unknown>>
    const before = JSON.stringify(map)
    expect(Object.values(map).map(oldRead)).toEqual([{ d: dayOf(at(8)), sport: 'other', min: 34 }, null])
    // Its start, its health read and its own new activity leave them alone.
    const { state, broken } = checkProfile(S)
    expect(broken).toEqual([])
    expect(state.activities).toBe(S.activities)
    oldMerge(map, walkId(at(8)), { d: '2026-11-12', sport: 'other', min: 34 })
    expect(JSON.stringify(map)).toBe(before)
  })

  it('still reads an entry with more in it than this version knows', () => {
    expect(readActivity({ d: '2026-11-12', sport: 'walk', min: 30, kcal: 100, kcalWithRest: 150, more: 1 })).toEqual({
      d: '2026-11-12',
      sport: 'walk',
      min: 30,
      kcal: 100,
      src: 'manual'
    })
  })
})
