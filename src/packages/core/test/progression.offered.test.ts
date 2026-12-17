import { describe, expect, it } from 'vitest'
import {
  offeredRules,
  nextPrescription,
  POLICIES_FOR,
  routinesOnRule,
  switchRule,
  SWITCHABLE_RULES
} from '../progression.ts'
import type { Routine } from '../model.ts'

describe('switching progression rules off', () => {
  it('offers every rule until one is switched off', () => {
    expect(offeredRules({}, 'reps')).toEqual(POLICIES_FOR.reps)
    expect(offeredRules({ rulesOff: ['ladder', 'density'] }, 'reps')).toEqual(
      POLICIES_FOR.reps.filter(id => id !== 'ladder' && id !== 'density')
    )
  })

  it('always offers no progression, even with every rule off', () => {
    expect(offeredRules({ rulesOff: [...SWITCHABLE_RULES] }, 'reps')).toEqual(['off'])
  })

  it('keeps the rule chosen now in the list, in its place', () => {
    expect(offeredRules({ rulesOff: [...SWITCHABLE_RULES] }, 'reps', 'double')).toEqual(['off', 'double'])
  })

  it('switches off and on again, leaving a rule it does not know alone', () => {
    const S: { rulesOff?: string[] | null } = { rulesOff: ['from-a-newer-app'] }
    switchRule(S, 'ladder', false)
    switchRule(S, 'ladder', false)
    expect(S.rulesOff).toEqual(['from-a-newer-app', 'ladder'])
    switchRule(S, 'ladder', true)
    expect(S.rulesOff).toEqual(['from-a-newer-app'])
  })

  it('does not change what a routine on that rule is told to lift', () => {
    const workouts = [
      {
        id: 'w',
        d: '2026-11-01',
        entries: [{ id: '0025', target: { sets: 1, reps: 5, weight: 60 }, sets: [{ w: 60, r: 5, done: true }] }]
      }
    ]
    const cfg = { id: '0025', sets: 1, reps: 5, weight: 60, prog: 'greyskull' }
    const before = nextPrescription({ unit: 'kg', workouts }, cfg)
    expect(before).toMatchObject({ policy: 'greyskull', kind: 'up' })
    expect(nextPrescription({ unit: 'kg', workouts, rulesOff: ['greyskull'] }, cfg)).toEqual(before)
  })

  it('finds the routines on a rule, by the routine, an exercise or the default', () => {
    const routine = (id: string, prog?: string, own?: string): Routine => ({
      id,
      name: id,
      ...(prog ? { prog } : {}),
      ex: [{ id: '0025', mode: 'reps', sets: 3, reps: 5, ...(own ? { prog: own } : {}) }]
    })
    const S = {
      progDefault: 'double',
      routines: [routine('a'), routine('b', 'linear'), routine('c', 'linear', 'double')]
    }
    expect(routinesOnRule(S, 'double').map(r => r.id)).toEqual(['a', 'c'])
    expect(routinesOnRule(S, 'linear').map(r => r.id)).toEqual(['b'])
    expect(routinesOnRule(S, 'ladder')).toEqual([])
  })
})
