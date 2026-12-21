import { describe, expect, it } from 'vitest'
import { applyPulled, applyResults, clockOffset, countPending, hashOf, keyOf, pendingChanges } from './record-sync.ts'
import type { Change, ChangeResult, Known, SyncedRecord } from './record-sync.ts'

let n = 0
const id = () => 'op' + ++n
const doc = () => ({
  unit: 'kg',
  workouts: [
    { id: 'w1', d: '2026-12-01', entries: [] },
    { id: 'w2', d: '2026-12-02', entries: [] }
  ],
  routines: [{ id: 'r1', name: 'Push' }],
  exWeights: { squat: { w: 100 } },
  active: { id: 'running' },
  _ts: 5
})
// What the server answers when it writes every change it is sent.
const okAll = (sent: Change[]): ChangeResult[] =>
  sent.map((c, i) => ({ opId: c.opId, status: 'ok', version: c.baseVersion + 1, seq: 100 + i }))
const synced = (S: ReturnType<typeof doc>) => {
  const sent = pendingChanges(S, {}, 1, id)
  return applyResults(S, {}, sent, okAll(sent)).known
}
const rec = (over: Partial<SyncedRecord> & Pick<SyncedRecord, 'kind' | 'id'>): SyncedRecord => ({
  version: 2,
  seq: 200,
  ord: null,
  deleted: false,
  data: null,
  ...over
})

it('a unit switch goes out before the records it converted', () => {
  const S = { ...doc(), unitSet: { at: 1, convert: true } }
  const sent = pendingChanges(S, {}, 1, id).map(c => c.id)
  expect(sent.slice(0, 2).toSorted()).toEqual(['unit', 'unitSet'])
})

describe('record sync, the app side', () => {
  it('keeps the entries of a map it does not know (a newer app added it), instead of deleting them', () => {
    const S = doc()
    const known = synced(S)
    const pulled = applyPulled(S, known, [
      rec({ kind: 'map_entry', id: 'fromTheFuture:a:1', data: { v: 1 } }),
      rec({ kind: 'map_entry', id: 'fromTheFuture:b', data: { v: 2 } })
    ])
    expect(pulled.S.fromTheFuture).toEqual({ 'a:1': { v: 1 }, b: { v: 2 } })
    expect(pendingChanges(pulled.S, pulled.known, 2, id)).toEqual([])
    // And a change elsewhere sends only itself.
    const sent = pendingChanges({ ...pulled.S, unit: 'lb' }, pulled.known, 3, id)
    expect(sent.map(c => keyOf(c.kind, c.id))).toEqual(['setting:unit'])
  })

  it('sends every record of a copy the server has never seen, and nothing once it confirmed them', () => {
    const S = doc()
    const sent = pendingChanges(S, {}, 1000, id)
    expect(sent.map(c => keyOf(c.kind, c.id)).sort()).toEqual([
      'map_entry:exWeights:squat',
      'routine:r1',
      'setting:unit',
      'workout:w1',
      'workout:w2'
    ])
    expect(sent.every(c => c.baseVersion === 0 && c.at === 1000)).toBe(true)
    expect(sent.filter(c => c.kind === 'workout').map(c => c.ord)).toEqual([0, 1])
    const { known, changed } = applyResults(S, {}, sent, okAll(sent))
    expect(changed).toBe(false)
    expect(known['workout:w1']).toEqual({ v: 1, h: hashOf(S.workouts[0]), o: 0 })
    expect(countPending(S, known)).toBe(0)
  })

  it('an edit, a new item at the top and a deletion are three changes, made on the versions last seen', () => {
    const S = doc()
    const known = synced(S)
    const next = {
      ...S,
      workouts: [{ id: 'w0', d: '2026-11-30', entries: [] }, { ...S.workouts[0]!, note: 'x' }, S.workouts[1]!],
      routines: []
    }
    const sent = pendingChanges(next, known, 2000, id)
    expect(sent.map(c => [c.kind, c.id, c.baseVersion, c.ord ?? null, !!c.deleted])).toEqual([
      ['workout', 'w0', 0, -1, false],
      ['workout', 'w1', 1, 0, false],
      ['routine', 'r1', 1, null, true]
    ])
  })

  it("a change that lost to a later edit takes the server's record into the copy", () => {
    const S = doc()
    const known = synced(S)
    const next = { ...S, unit: 'lb' }
    const sent = pendingChanges(next, known, 3000, id)
    const out = applyResults(next, known, sent, [
      { opId: sent[0]!.opId, status: 'kept', record: rec({ kind: 'setting', id: 'unit', version: 3, data: 'st' }) }
    ])
    expect(out.changed).toBe(true)
    expect(out.S.unit).toBe('st')
    expect(out.known['setting:unit']!.v).toBe(3)
    expect(countPending(out.S, out.known)).toBe(0)
  })

  it('a pull takes what changed on the server, but not over a change still waiting here', () => {
    const S = doc()
    const known = synced(S)
    const mine = { ...S, routines: [{ id: 'r1', name: 'Push (mine)' }] }
    const out = applyPulled(mine, known, [
      rec({ kind: 'routine', id: 'r1', data: { id: 'r1', name: 'Push (theirs)' } }),
      rec({ kind: 'workout', id: 'w2', deleted: true }),
      rec({ kind: 'workout', id: 'w3', ord: 0.5, data: { id: 'w3', d: '2026-12-01', entries: [] } }),
      rec({ kind: 'map_entry', id: 'exWeights:bench', data: { w: 80 } })
    ])
    expect(out.S.routines).toEqual([{ id: 'r1', name: 'Push (mine)' }])
    expect((out.S.workouts as { id: string }[]).map(w => w.id)).toEqual(['w1', 'w3'])
    expect(out.S.exWeights).toEqual({ squat: { w: 100 }, bench: { w: 80 } })
    expect(out.S.active).toEqual({ id: 'running' })
    expect(out.known['routine:r1']!.v).toBe(1)
    expect(out.known['workout:w2']).toBeUndefined()
    // what is left to send: the routine, on the version it was made on
    expect(pendingChanges(out.S, out.known, 1, id).map(c => [c.id, c.baseVersion])).toEqual([['r1', 1]])
  })

  it('says where the first record it did not take stands, and none when it took them all', () => {
    const S = doc()
    const known = synced(S)
    const mine = { ...S, routines: [{ id: 'r1', name: 'Push (mine)' }] }
    const theirs = rec({ kind: 'routine', id: 'r1', seq: 7, data: { id: 'r1', name: 'Push (theirs)' } })
    const other = rec({ kind: 'setting', id: 'unit', seq: 6, data: 'lb' })
    expect(applyPulled(mine, known, [other, theirs]).held).toBe(7)
    const all = applyPulled(S, known, [other, theirs])
    expect(all.held).toBeNull()
    // The records it did not touch are the very same objects.
    expect(all.S.workouts).toBe(S.workouts)
  })

  it('an edit sent and taken back does not come back from the server; what was written on top of it does', () => {
    const S = doc()
    const known = synced(S)
    const inflight = pendingChanges({ ...S, unit: 'lb' }, known, 2, id)
    const landed = rec({ kind: 'setting', id: 'unit', seq: 9, data: 'lb' })
    const out = applyPulled(S, known, [landed], { inflight })
    expect([out.S.unit, out.held]).toEqual(['kg', 9])
    const theirs = applyPulled(S, known, [{ ...landed, version: 3, data: 'st' }], { inflight })
    expect([theirs.S.unit, theirs.held]).toEqual(['st', null])
  })

  it('of an answer and a pull of the same record, the one with the later version counts', () => {
    const S = { ...doc(), unit: 'lb' }
    const known = synced(doc())
    const inflight = pendingChanges(S, known, 2, id)
    const pulled = applyPulled(S, known, [rec({ kind: 'setting', id: 'unit', version: 5, data: 'lb' })], { inflight })
    expect(pulled.inflight?.map(c => c.seen)).toEqual([5])
    const answer = (version: number) => {
      const theirs = rec({ kind: 'setting', id: 'unit', version, data: 'theirs' })
      const results = inflight.map((c): ChangeResult => ({ opId: c.opId, status: 'kept', record: theirs }))
      const out = applyResults(pulled.S, pulled.known, pulled.inflight ?? [], results)
      return [out.S.unit, out.known['setting:unit']?.v]
    }
    expect(answer(4)).toEqual(['lb', 5])
    expect(answer(6)).toEqual(['theirs', 6])
    // What it did not take, or knew already, is not noted.
    const other = rec({ kind: 'setting', id: 'unit', version: 5, data: 'st' })
    expect(applyPulled(S, known, [other], { inflight }).inflight).toEqual(inflight)
  })

  it('a change made the same way on two devices is not sent again once the pull brings it', () => {
    const S = doc()
    const known = synced(S)
    const mine = { ...S, routines: [{ id: 'r1', name: 'Pull' }] }
    const out = applyPulled(mine, known, [rec({ kind: 'routine', id: 'r1', ord: 0, data: { id: 'r1', name: 'Pull' } })])
    expect(out.known['routine:r1']!.v).toBe(2)
    expect(countPending(out.S, out.known)).toBe(0)
  })

  it("the first pull takes the server's records over this copy's, and what only this copy has goes up after", () => {
    const S = { ...doc(), unit: 'lb', routines: [{ id: 'r9', name: 'Mine' }] }
    const out = applyPulled(
      S,
      {},
      [
        rec({ kind: 'setting', id: 'unit', data: 'kg' }),
        rec({ kind: 'routine', id: 'r1', ord: 0, data: { id: 'r1', name: 'Push' } })
      ],
      { adopt: true }
    )
    expect(out.S.unit).toBe('kg')
    const left = pendingChanges(out.S, out.known, 1, id)
      .map(c => keyOf(c.kind, c.id))
      .sort()
    expect(left).toEqual(['map_entry:exWeights:squat', 'routine:r9', 'workout:w1', 'workout:w2'])
  })

  it('a record whose keys come back in another order is the same record', () => {
    expect(hashOf({ a: 1, b: [{ c: 2, d: 3 }] })).toBe(hashOf({ b: [{ d: 3, c: 2 }], a: 1 }))
    expect(hashOf({ a: 1 })).not.toBe(hashOf({ a: 2 }))
    const S = doc()
    const known: Known = synced(S)
    const out = applyPulled(S, known, [
      rec({ kind: 'workout', id: 'w1', version: 1, ord: 0, data: { entries: [], d: '2026-12-01', id: 'w1' } })
    ])
    expect(out.changed).toBe(false)
  })
})

// A conflict goes to the later edit, so a phone stamps its edits on the server's clock (#92).
describe('clockOffset', () => {
  it("is the server's clock minus this device's, at the middle of the round trip", () => {
    expect(clockOffset(10_000, 1_000, 1_200)).toBe(8_900) // device 8.9 s behind
    expect(clockOffset(1_000, 3_600_000, 3_600_400)).toBe(-3_599_200) // device an hour ahead
  })
  it('is null for an answer without a clock, a clock that is not one, or one put back meanwhile', () => {
    expect(clockOffset(undefined, 1, 2)).toBeNull()
    expect(clockOffset('5', 1, 2)).toBeNull()
    expect(clockOffset(Number.NaN, 1, 2)).toBeNull()
    expect(clockOffset(5, 20_000, 1_000)).toBeNull()
  })
  it('stays what it was after a round trip too slow to tell, unless that cannot be right', () => {
    expect(clockOffset(15_000, 0, 20_000, 700)).toBe(700)
    expect(clockOffset(86_415_000, 0, 20_000, 700)).toBe(86_405_000)
  })
})
