import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { hasOpenSets } from '../cut-sets.ts'
import { supersetUnits, unitOf } from '../history.ts'
import { joinSuperset, leaveSuperset, unitGoesOnAt } from '../live-supersets.ts'
import type { Entry, SetRow } from '../model.ts'
import { supersetMeta } from '../superset-meta.ts'
import { opensRound, restSecFor, supersetFlowStep } from '../supersetFlow.ts'

/** The minutes at which its sets were ticked, null for one still open. */
const lift = (id: string, sets: (number | null)[], sg?: string, group: object = {}): Entry => ({
  id,
  sets: sets.map((at): SetRow => ({ w: 40, r: 10, done: at !== null, ...(at === null ? {} : { at }) })),
  target: { sets: sets.length, reps: 10, restSec: 90, ...(sg ? { sg, ...group } : {}) },
  ...(sg ? { sg } : {})
})
const FACE = { sgName: 'Face and abs', sgRest: 75 }
const ids = (A: { entries: Entry[] }) => supersetUnits(A.entries).map(u => u.map(i => A.entries[i]?.id).join('+'))
const current = (A: { entries: Entry[]; cur: number }) => A.entries[A.cur]?.id ?? ''
const at = (A: { entries: Entry[] }, id: string) => A.entries.findIndex(e => e.id === id)

/** Ticks the next open set of the current exercise and moves the marker as the screen does. */
function tick(A: { entries: Entry[]; cur: number }, when: number): { opens: boolean; roundDone: boolean } {
  const idx = A.cur
  const sets = A.entries[idx]?.sets ?? []
  const i = sets.findIndex(s => !s.done)
  sets[i] = { ...sets[i], done: true, at: when }
  const unit = unitOf(supersetUnits(A.entries), idx)
  const step = supersetFlowStep(A.entries, unit, idx)
  const opens = opensRound(A.entries, unit, idx, i)
  A.cur = step?.nextIdx ?? idx
  return { opens, roundDone: !!step?.roundDone }
}

describe('joinSuperset', () => {
  // The case of #568: rows and calf raises split up, the rows done, then the calf raises go with the next superset.
  it('takes an exercise split off one superset into the next one, with that one’s name and rest', () => {
    const old = { sgName: 'Rows and calves', sgRest: 60 }
    const A = {
      cur: 0,
      entries: [
        lift('rows', [null, null], 'a', old),
        lift('calves', [null, null], 'a', old),
        lift('face', [null, null], 'b', FACE),
        lift('crunch', [null, null], 'b', FACE)
      ]
    }
    leaveSuperset(A, 1)
    expect(ids(A)).toEqual(['rows', 'calves', 'face+crunch'])
    expect(A.entries[0]).toEqual(lift('rows', [null, null]))
    expect(A.entries[1]).toEqual(lift('calves', [null, null]))
    A.entries[0] = lift('rows', [1, 2])
    A.cur = 1

    expect(joinSuperset(A, 1, 3)).toEqual({ indices: [0, 2, 3, 1] })
    expect(ids(A)).toEqual(['rows', 'face+crunch+calves'])
    expect(current(A)).toBe('face')
    expect(supersetMeta(A.entries, [1, 2, 3], { onTarget: true })).toEqual({ name: 'Face and abs', rest: 75 })
    expect(restSecFor(A.entries, [1, 2, 3], 120)).toBe(75)
    expect(A.entries[3]?.target).toMatchObject({ sg: 'b', ...FACE, restSec: 90 })
  })

  it('links two exercises on their own, wherever they stand, and leaves out what an old superset left on them', () => {
    const stale = { ...lift('a', [null]), target: { sg: 'old', sgName: 'Old', sgRest: 30 } }
    const A = { cur: 0, entries: [stale, lift('b', [null]), lift('c', [null])] }
    joinSuperset(A, 2, 0)
    expect(ids(A)).toEqual(['a+c', 'b'])
    expect(supersetMeta(A.entries, [0, 1], { onTarget: true })).toEqual({ name: '', rest: 0 })
    expect(A.entries[0]?.target?.sg).toBe(A.entries[0]?.sg)
  })

  it('moves a member over from another superset, which goes on without it', () => {
    const three = ['a', 'b', 'c'].map(id => lift(id, [null], 'x'))
    const A = { cur: 0, entries: [...three, lift('d', [null], 'y'), lift('e', [null], 'y')] }
    joinSuperset(A, 1, 4)
    expect(ids(A)).toEqual(['a+c', 'd+e+b'])
    joinSuperset(A, at(A, 'a'), at(A, 'd'))
    expect(ids(A)).toEqual(['c', 'd+e+b+a'])
    expect(A.entries[0]?.sg).toBeUndefined()
    expect(current(A)).toBe('d')
  })

  it('goes on in the middle of a round: who still owes a set comes first, then the one that joined', () => {
    const A = {
      cur: 0,
      entries: [lift('calves', [9, null]), lift('face', [1, 3, null], 'b'), lift('crunch', [2, null, null], 'b')]
    }
    joinSuperset(A, 0, 1)
    const order: string[] = []
    for (let t = 10; A.entries.some(hasOpenSets); t++) {
      order.push(current(A))
      tick(A, t)
    }
    expect(order).toEqual(['crunch', 'calves', 'face', 'crunch'])
  })

  it('keeps the marker where it is when the exercise that moves is not the current one', () => {
    const A = { cur: 1, entries: [lift('x', [null]), lift('y', [null]), lift('z', [null])] }
    joinSuperset(A, 0, 2)
    expect(ids(A)).toEqual(['y', 'z+x'])
    expect(current(A)).toBe('y')
    const B = { cur: 1, entries: [lift('x', [null]), lift('y', [null], 'g'), lift('z', [null], 'g')] }
    joinSuperset(B, 0, 1)
    expect(current(B)).toBe('y')
  })

  it.each([
    ['ahead', [1, 2, 3, null, null]],
    ['behind', [null, null, null, null, null]]
  ])('knows a round from a late set with an exercise that joined %s', (_, sets) => {
    const A = { cur: 0, entries: [lift('new', sets), lift('one', [4, null, null, null])] }
    joinSuperset(A, 0, 1)
    expect(tick(A, 10)).toEqual({ opens: true, roundDone: false })
    expect(tick(A, 11).roundDone).toBe(true)
    // Out of order: the last one again, then the first one late, whose round is over already.
    A.cur = 1
    tick(A, 12)
    A.cur = 0
    expect(tick(A, 13).opens).toBe(false)
  })

  it('keeps two supersets of one id apart: a routine and its copy done together', () => {
    const [a, b, d, e] = ['a', 'b', 'd', 'e'].map(id => lift(id, [null], 'x'))
    const A = { cur: 0, entries: [a, b, lift('c', [null]), d, e] as Entry[] }
    joinSuperset(A, 2, 3)
    expect(ids(A)).toEqual(['a+b', 'd+e+c'])
  })

  it('takes the clock of a superset that has not started', () => {
    const sgCircuit = { mode: 'emom', every: 60, count: 10 }
    const A = { cur: 0, entries: [lift('a', [null]), lift('b', [null], 'c', { sgCircuit })] }
    joinSuperset(A, 0, 1)
    expect(A.entries.map(e => e.target?.sgCircuit)).toEqual([sgCircuit, sgCircuit])
    leaveSuperset(A, 1)
    expect(A.entries.map(e => e.target?.sgCircuit)).toEqual([undefined, undefined])
  })

  it('leaves the marker of a past workout alone, and does nothing for its own superset', () => {
    const A = { cur: 0, entries: [lift('a', [1]), lift('b', [2]), lift('c', [3])] }
    joinSuperset(A, 0, 2, { parked: true })
    expect(ids(A)).toEqual(['b', 'c+a'])
    expect(current(A)).toBe('a')
    expect(A.entries.some(e => 'ahead' in e)).toBe(false)
    expect(joinSuperset(A, 1, 2)).toBeNull()
    expect(joinSuperset(A, 1, 7)).toBeNull()
  })
})

describe('leaveSuperset', () => {
  const three = () => ({
    cur: 1,
    entries: [lift('a', [1, null], 'g', FACE), lift('b', [null, null], 'g', FACE), lift('c', [null, null], 'g', FACE)]
  })

  it.each([
    ['a', ['a', 'b+c'], 'b'],
    ['b', ['a+c', 'b'], 'c'],
    ['c', ['a+b', 'c'], 'b']
  ])('takes %s out of three, and the others stay together', (id, units, next) => {
    const A = three()
    leaveSuperset(A, at(A, id))
    expect(ids(A)).toEqual(units)
    expect(current(A)).toBe(next)
    expect(A.entries[at(A, id)]?.target).toEqual({ sets: 2, reps: 10, restSec: 90 })
  })

  it('is no superset any more with one left, and keeps the marker with nobody else to do', () => {
    const A = { cur: 1, entries: [lift('a', [1], 'g', FACE), lift('b', [null], 'g', FACE)] }
    leaveSuperset(A, 1)
    expect(A.entries).toEqual([lift('a', [1]), lift('b', [null])])
    expect(current(A)).toBe('b')
    expect(leaveSuperset(A, 0)).toBeNull()
  })
})

describe('unitGoesOnAt', () => {
  it('stays for the other side of a set half done', () => {
    const side = (done: boolean) => ({ w: 10, r: 5, done })
    const half: Entry = { id: 'a', sg: 'g', sets: [{ done: false, at: 5, sides: { L: side(true), R: side(false) } }] }
    expect(unitGoesOnAt([half, lift('b', [null], 'g')], [0, 1])).toBe(0)
    const rows: Entry = {
      id: 'a',
      sg: 'g',
      sets: [
        { sec: 30, side: 'L', done: true, at: 5 },
        { sec: 30, side: 'R', done: false }
      ]
    }
    expect(unitGoesOnAt([rows, lift('b', [null], 'g')], [0, 1])).toBe(0)
    expect(unitGoesOnAt([lift('a', [1], 'g'), lift('b', [2], 'g')], [0, 1])).toBeNull()
  })
})

// Whatever is linked and taken out, and whenever: every exercise keeps its own sets, supersets stay in one piece,
// and a superset asks each exercise once a round, for as long as it has sets.
it('never loses a set, and never asks an exercise twice in a round', () => {
  const step = fc.record({ kind: fc.constantFrom('join', 'leave', 'tick', 'go'), a: fc.nat(5), b: fc.nat(5) })
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 1, max: 4 }), { minLength: 2, maxLength: 6 }),
      fc.array(step),
      (sizes, steps) => {
        const A = { cur: 0, entries: sizes.map((n, k) => lift(`e${k}`, Array<null>(n).fill(null))) }
        let now = 1
        const logged = new Map<string, number>()
        const doTick = () => {
          if (!hasOpenSets(A.entries[A.cur])) return
          logged.set(current(A), (logged.get(current(A)) ?? 0) + 1)
          tick(A, now++)
        }
        for (const { kind, a, b } of steps) {
          const i = a % sizes.length
          if (kind === 'join') joinSuperset(A, i, b % sizes.length)
          else if (kind === 'leave') leaveSuperset(A, i)
          else if (kind === 'go') A.cur = i
          else doTick()
          expect(A.entries.map(e => e.id).toSorted()).toEqual(sizes.map((_, k) => `e${k}`))
          for (const e of A.entries) {
            expect(e.sets.length).toBe(sizes[Number(e.id.slice(1))])
            expect(e.sets.filter(s => s.done).length).toBe(logged.get(e.id) ?? 0)
            expect(e.target?.sg).toBe(e.sg)
          }
          const groups = supersetUnits(A.entries).filter(u => u.length > 1)
          expect(new Set(groups.map(u => A.entries[u[0] ?? -1]?.sg)).size).toBe(groups.length)
          expect(A.entries.filter(e => e.sg).length).toBe(groups.flat().length)
        }
        const unit = unitOf(supersetUnits(A.entries), A.cur)
        A.cur = hasOpenSets(A.entries[A.cur]) ? A.cur : (unitGoesOnAt(A.entries, unit) ?? A.cur)
        let round: string[] = []
        while (unit.length > 1 && unit.some(i => hasOpenSets(A.entries[i]))) {
          expect(round).not.toContain(current(A))
          round.push(current(A))
          const { roundDone } = tick(A, now++)
          if (roundDone) round = []
        }
      }
    )
  )
})
