import { describe, expect, it } from 'vitest'
import {
  applyPulled,
  applyResults,
  clockOffset,
  countPending,
  editedSince,
  hashOf,
  keyOf,
  pendingChanges
} from './record-sync.ts'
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

  it('an edit sent and taken back waits for the answer, as long as the server may hold it', () => {
    const S = doc()
    const known = synced(S)
    const inflight = pendingChanges({ ...S, unit: 'lb' }, known, 2, id)
    const landed = rec({ kind: 'setting', id: 'unit', seq: 9, data: 'lb' })
    const out = applyPulled(S, known, [landed], { inflight })
    expect([out.S.unit, out.held]).toEqual(['kg', 9])
    expect(applyPulled(S, known, [{ ...landed, version: 1, data: 'kg' }], { inflight }).held).toBeNull()
  })

  it('a change that lost leaves the edit made here since, which goes out on the version it was made on', () => {
    const S = doc()
    const known = synced(S)
    const sent = pendingChanges({ ...S, unit: 'lb' }, known, 2, id)
    const now = { ...S, unit: 'st' }
    const same = (D: Record<string, unknown>) => D
    expect(editedSince({ ...S, unit: 'lb' }, known, sent, same)).toEqual(new Set())
    expect(editedSince(S, known, sent, same)).toEqual(new Set()) // taken back: nothing of its own to send
    expect(editedSince(now, known, sent, D => ({ ...D, unit: 'st' }))).toEqual(new Set()) // only converted
    const edited = editedSince(now, known, sent, same)
    expect(edited).toEqual(new Set(['setting:unit']))
    const theirs = rec({ kind: 'setting', id: 'unit', data: 'theirs' })
    const lost = sent.map((c): ChangeResult => ({ opId: c.opId, status: 'kept', record: theirs }))
    const out = applyResults(now, known, sent, lost, edited)
    expect(out.S).toBe(now)
    expect(pendingChanges(out.S, out.known, 3, id).map(c => [c.data, c.baseVersion])).toEqual([['st', 1]])
  })

  it('an answer older than what a pull brought since changes nothing', () => {
    const S = { ...doc(), unit: 'lb' }
    const known = synced(doc())
    const sent = pendingChanges(S, known, 2, id)
    // Written elsewhere since, and just what this copy has: taken as it is, at version 5.
    const pulled = applyPulled(S, known, [rec({ kind: 'setting', id: 'unit', version: 5, data: 'lb' })])
    const theirs = rec({ kind: 'setting', id: 'unit', version: 4, data: 'theirs' })
    const kept = sent.map((c): ChangeResult => ({ opId: c.opId, status: 'kept', record: theirs }))
    for (const results of [kept, okAll(sent)]) {
      const out = applyResults(pulled.S, pulled.known, sent, results)
      expect([out.S, out.known['setting:unit']?.v]).toEqual([pulled.S, 5])
    }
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
  it('is null for an answer without a clock, a clock that is not one, or a round trip too slow to tell', () => {
    expect(clockOffset(undefined, 1, 2)).toBeNull()
    expect(clockOffset('5', 1, 2)).toBeNull()
    expect(clockOffset(Number.NaN, 1, 2)).toBeNull()
    expect(clockOffset(5, 20_000, 1_000)).toBeNull()
    expect(clockOffset(5, 0, 10_001)).toBeNull()
  })
})
