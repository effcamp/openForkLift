// Devices that each changed the profile while they were apart, by the rule of the sync (lib/edit-list.ts) and the server's own
// (packages/db/test/pretend-server.ts), without the store: for what a field of the profile has to stand.
import { expect } from 'vitest'
import { confirm, noteEdits, takeRecords, toSend } from '../../lib/edit-list.ts'
import { joinProfile, splitProfile } from '@forklift/db/records'
import { pretendServer } from '@forklift/db/pretend-server'

const NOBODY = new Set()
const marks = () => ({ confirmed: {}, pending: {} })

/** What of a copy is of all devices: the workout that runs is not. */
const shared = S => joinProfile(splitProfile(S))

function meetInOrder(base, changes, order) {
  const server = pretendServer({ now: () => 1_000_000 })
  const sync = d => {
    const { edits } = toSend(d.S, d.marks, Infinity)
    const answer = server.exchange({ unit: 'kg', since: d.cursor, edits })
    const then = { confirmed: d.marks.confirmed, pending: d.marks.pending }
    confirm(d.marks, edits, NOBODY)
    d.S = takeRecords(d.S, d.marks, answer.records, then).S
    d.cursor = answer.cursor
  }
  const first = { S: structuredClone(base), marks: marks(), cursor: 0 }
  noteEdits({}, first.S, first.marks, 10)
  sync(first)
  const devices = changes.map(([at, change]) => {
    const d = structuredClone(first)
    const next = structuredClone(d.S)
    change(next)
    noteEdits(d.S, next, d.marks, at)
    d.S = next
    return d
  })
  for (const i of [...order, ...order]) sync(devices[i])
  for (const d of devices) expect(shared(d.S)).toEqual(shared(devices[0].S))
  return devices[0].S
}

/** Two devices have `base`, each changes it by itself (`a`, `b`: when, and a function that does it), and then they sync, in either order: what both have after that. */
export function meet(base, a, b) {
  const ends = [
    [0, 1],
    [1, 0]
  ].map(order => meetInOrder(base, [a, b], order))
  expect(shared(ends[1])).toEqual(shared(ends[0]))
  return ends[0]
}
