import { describe, expect, it } from 'vitest'
import { comingDays } from '../coming-days.ts'
import { startPass } from '../rotation.ts'
import type { State, Workout } from '../model.ts'

const TODAY = '2026-09-10' // a Thursday
const NOW = Date.parse(TODAY + 'T08:00:00')
const profile = (over: Partial<State> = {}, sequence = ['a', 'b', 'rest', 'c']): State => {
  const s = {
    routines: ['a', 'b', 'c', 'own'].map(id => ({ id, name: id.toUpperCase(), ex: [] })),
    workouts: [],
    week: {},
    dayPlan: {},
    scheduleMode: 'rotation',
    rotation: { id: 'r1', sequence, label: '' },
    ...over
  } as unknown as State
  if (!over.queue) startPass(s, TODAY, NOW)
  return s
}
const logged = (id: string, d: string): Workout => ({
  id: id + d,
  d,
  start: Date.parse(d + 'T18:00:00'),
  end: Date.parse(d + 'T19:00:00'),
  routineIds: [id],
  name: id.toUpperCase(),
  entries: []
})
const short = (s: State) =>
  comingDays(s, TODAY).map(d => [d.kind, d.by, d.ids.join('+'), d.next].filter(Boolean).join(' '))

describe('what is set for the days ahead of a loop', () => {
  it('nothing set: every day is open, and only the first says what is next now', () => {
    expect(short(profile())).toEqual(['open a', 'open', 'open', 'open', 'open', 'open', 'open'])
    expect(comingDays(profile(), TODAY).map(d => d.iso)).toEqual([
      TODAY,
      '2026-09-11',
      '2026-09-12',
      '2026-09-13',
      '2026-09-14',
      '2026-09-15',
      '2026-09-16'
    ])
  })

  it('a rest and a routine set by hand, of the running part or a later one; the next one skips what has its day', () => {
    const s = profile({ dayPlan: { [TODAY]: 'rest', '2026-09-12': 'a', '2026-09-14': 'c', '2026-09-15': 'own' } })
    expect(short(s)).toEqual([
      'rest you',
      'open b',
      'planned you a',
      'open',
      'planned you c',
      'planned you own',
      'open'
    ])
  })

  it('trained today, then the rest day the loop has now, then open days', () => {
    const s = profile({
      rotation: { id: 'r1', sequence: ['a', 'b', 'rest', 'c'], label: '', at: 3 },
      queue: { ids: ['c'], since: NOW, startsOn: '2026-09-12', rotationId: 'r1' },
      workouts: [logged('b', TODAY)]
    })
    expect(short(s).slice(0, 4)).toEqual(['done', 'rest loop', 'open c', 'open'])
  })

  it('trained something else today: what was set for today is still to do', () => {
    const s = profile({ dayPlan: { [TODAY]: 'b' } })
    s.workouts = [logged('a', TODAY)]
    expect(short(s)[0]).toBe('planned you b')
    s.workouts = [logged('a', TODAY), logged('b', TODAY)]
    expect(short(s)[0]).toBe('done')
  })

  it('between two rounds of a loop without rest days nothing is called a rest day', () => {
    const s = profile({ queue: { ids: ['a', 'b'], since: NOW, startsOn: '2026-09-12', rotationId: 'r1' } }, ['a', 'b'])
    expect(short(s).slice(0, 3)).toEqual(['open', 'open', 'open a'])
  })

  it('a routine on a fixed weekday beside the loop is set for its day, one of the loop is not', () => {
    const s = profile({ week: { 4: ['own'], 6: ['own', 'a'] } }) // Thursday and Saturday
    expect(short(s).slice(0, 3)).toEqual(['planned weekday own', 'open a', 'planned weekday own'])
  })

  it('a loop that is not running, or none, has open days with nothing next', () => {
    expect(new Set(short(profile({ queue: { ids: [] } })))).toEqual(new Set(['open']))
  })
})
