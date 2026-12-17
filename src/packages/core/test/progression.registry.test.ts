import { describe, expect, it } from 'vitest'
import { nextPrescription, POLICIES, POLICIES_FOR, ruleOf } from '../progression.ts'
import { RULES } from '../progression/rules/index.ts'
import { RANGE_POLICIES } from '../routine-write.ts'

const session = (d: string, reps: number) => ({
  id: d,
  d,
  entries: [
    {
      id: '0025',
      target: { sets: 3, reps: 8, weight: 60 },
      sets: Array.from({ length: 3 }, () => ({ w: 60, r: reps, done: true }))
    }
  ]
})

describe('the list of progression rules', () => {
  it('gives every rule an id of its own, a name, a description and something to drive', () => {
    expect(new Set(POLICIES).size).toBe(RULES.length)
    for (const rule of RULES) {
      expect(ruleOf(rule.id)).toBe(rule)
      expect(rule.name).not.toBe('')
      expect(rule.description).not.toBe('')
      expect(rule.modes.length).toBeGreaterThan(0)
    }
  })

  // Saved routines hold these: a rule may be added, never renamed or taken out.
  it('still knows every id a saved routine may hold', () => {
    for (const id of 'off linear greyskull double steady triple undulating density ladder time'.split(' '))
      expect(POLICIES).toContain(id)
    expect(RANGE_POLICIES).toEqual(['double', 'steady', 'triple'])
  })

  it('reads an id it does not know as no progression', () => {
    expect(ruleOf('gone')).toBeUndefined()
    expect(nextPrescription({ workouts: [] }, { id: '0025', prog: 'gone' })).toEqual({ policy: 'off', kind: 'off' })
  })

  it.each(POLICIES_FOR.reps.filter(id => id !== 'off'))('%s always says why, and stamps its own id', prog => {
    for (const workouts of [[], [session('2026-11-01', 8)], [session('2026-11-01', 5), session('2026-11-03', 5)]]) {
      const p = nextPrescription({ unit: 'kg', workouts }, { id: '0025', sets: 3, reps: 8, weight: 60, prog })
      expect(p.policy).toBe(prog)
      expect(p.why?.[0]).toBeTruthy()
    }
  })
})

describe('what a rule fills in when it is picked', () => {
  const cfg = { id: '0025', sets: 3, reps: 8 }
  it('Greyskull takes the last set to failure, but only when chosen itself and not decided yet', () => {
    const open = ruleOf('greyskull')?.opensWith
    expect(open?.(cfg, true)).toEqual({ ...cfg, lastToFailure: true })
    expect(open?.(cfg, false)).toEqual(cfg)
    expect(open?.({ ...cfg, lastToFailure: false }, true)).toEqual({ ...cfg, lastToFailure: false })
  })
  it('triple progression makes room for two more sets, and keeps a ceiling that is there', () => {
    const open = ruleOf('triple')?.opensWith
    expect(open?.(cfg, false)).toEqual({ ...cfg, setsMax: 5 })
    expect(open?.({ ...cfg, setsMax: 4 }, true)).toEqual({ ...cfg, setsMax: 4 })
  })
})
