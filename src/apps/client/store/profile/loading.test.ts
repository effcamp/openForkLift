// @vitest-environment happy-dom
// A save in which a number is an object that has no text of its own: comparing with one throws.
import { expect, it } from 'vitest'
import { opened } from './loading.ts'

const save = (n: unknown) => ({
  user: { id: 'me' },
  owner: 'me',
  lastSynced: n,
  skew: n,
  aside: n,
  S: { unit: 'kg', _ts: n, unitSet: { at: n, convert: true }, routines: [{ id: 'r1', name: 'Push', ex: [] }] },
  sync: {
    owner: 'me',
    server: '',
    cursor: 9,
    read: 9,
    start: null,
    unit: null,
    confirmed: { 'routine:r1': { at: 1, ord: n, movedAt: n } },
    pending: { 'routine:r1': { at: 2, ord: n, movedAt: n } }
  },
  stashes: { '|a': { uid: 'a', server: null, at: n, state: { unit: 'kg' } } }
})
const open = (n: unknown) => opened(save(n) as unknown as Parameters<typeof opened>[0])

it('opens without the number, and with all the rest', () => {
  const { save: now } = open(JSON.parse('{"toString":1}'))
  expect(now.S.routines).toEqual([{ id: 'r1', name: 'Push', ex: [] }])
  expect(now.S.unitSet).toEqual({ convert: true })
  expect(now.sync?.pending['routine:r1']?.at).toBe(2)
  expect(now.stashes).toEqual({ '|a': { uid: 'a', server: null, state: { unit: 'kg' } } })
  expect([now.lastSynced, now.skew]).toEqual([0, 0])
})

it('leaves one with its numbers as it is', () => {
  const { save: now, aside } = open(3)
  expect(aside).toBe(3)
  expect(now.S.unitSet).toEqual({ at: 3, convert: true })
  expect(now.sync?.confirmed).toEqual(save(3).sync.confirmed)
  expect(now.sync?.pending).toEqual(save(3).sync.pending)
  expect(now.stashes).toEqual(save(3).stashes)
})
