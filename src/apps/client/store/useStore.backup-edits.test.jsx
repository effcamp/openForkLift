// @vitest-environment happy-dom
// A backup brought in and "Reset everything", as the edits they are (store/profile/backups.ts): with more records than go in
// one call, with the app closed before they reached the server, and one after the other without a connection.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { mergeExercise } from '@forklift/core/exercise-merge'
import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'
import { reopen, savedRecs, useStore } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const ids = xs => (xs || []).map(x => x.id).sort()
const day = n => new Date(Date.UTC(2020, 0, 1 + n)).toISOString().slice(0, 10)
const workout = (id, n = 0) => ({ id, d: day(n), start: 1000 + n, end: 2000 + n, entries: [] })
const profile = (...workouts) => ({ ...clone(DEF), workouts })
const OFFLINE = new TypeError('Failed to fetch')
let uid = 'u0'
/** In step with a server that holds `S`. */
const inStep = async S => {
  const srv = recordServer(api, S)
  srv.markInStep(uid)
  await open()
  return srv
}
/** The app opened with what is saved. */
const open = async () => {
  await reopen()
  useStore.setState({ user: { id: uid }, ready: true })
}
const push = () => useStore.getState().pushState()
const here = () => ids(useStore.getState().S.workouts)

beforeEach(async () => { uid = 'u-' + Math.random().toString(36).slice(2); localStorage.clear(); await reopen(); api.mockReset() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

// #470, case 6: an import of more records than one call holds was given up halfway, and what had not gone was forgotten.
describe('a backup of more than 500 records', () => {
  const MANY = Array.from({ length: 1234 }, (_, i) => workout('b' + i, i))
  for (const merge of [true, false]) {
    it(`goes to the server whole, also when that is broken off (${merge ? 'merged' : 'in place of all'})`, async () => {
      const srv = await inStep(profile(workout('mine', 2000)))
      const asked = await useStore.getState().importConflict(profile(...MANY))
      useStore.getState().importBackup(profile(...MANY), { merge, asked })
      // The connection goes after the first call that took some.
      const answer = api.getMockImplementation()
      api.mockImplementation(async (...a) => {
        const out = await answer(...a)
        srv.failing = OFFLINE
        return out
      })
      await push()
      const part = srv.doc().workouts.length
      expect(part).toBeGreaterThan(1)
      expect(part).toBeLessThan(1234)
      expect(here()).toHaveLength(merge ? 1235 : 1234)

      api.mockImplementation(answer)
      srv.failing = null
      await open()
      await push()
      expect(ids(srv.doc().workouts)).toEqual(ids(merge ? [...MANY, workout('mine')] : MANY))
      expect(here()).toEqual(ids(srv.doc().workouts))
      expect(savedRecs().pending).toEqual({})
    })
  }
})

describe('closed before it reached the server', () => {
  it('a reset is in the save: the next start tells it, and what this device never heard of goes too', async () => {
    const srv = await inStep(profile(workout('w1'), workout('w2')))
    srv.failing = OFFLINE
    srv.write(profile(workout('w1'), workout('w2'), workout('elsewhere')), Date.now() - 1000)
    useStore.getState().resetEverything()
    await Promise.resolve()
    await open()
    expect(here()).toEqual([])
    srv.failing = null
    await push()
    expect(srv.doc().workouts).toEqual([])
    expect(here()).toEqual([])
    expect(savedRecs().reset).toBeUndefined()
  })
  it('and what was logged after it, on either device, stays', async () => {
    const srv = await inStep(profile(workout('w1')))
    srv.failing = OFFLINE
    useStore.getState().resetEverything()
    await Promise.resolve()
    await open()
    useStore.getState().update(s => { s.workouts.push(workout('new-here', 5)) })
    await Promise.resolve()
    await open()
    srv.failing = null
    srv.write(profile(workout('w1'), workout('new-there', 6)), Date.now() + 1000)
    await push()
    expect(here()).toEqual(['new-here', 'new-there'])
    expect(ids(srv.doc().workouts)).toEqual(['new-here', 'new-there'])
  })
  it('a backup is in the save as well, both what it brings and what it takes the place of', async () => {
    const srv = await inStep(profile(workout('w1'), workout('w2')))
    const backup = profile(workout('w2'), workout('old'))
    const asked = await useStore.getState().importConflict(backup)
    srv.failing = OFFLINE
    useStore.getState().importBackup(backup, { asked })
    await Promise.resolve()
    await open()
    expect(here()).toEqual(['old', 'w2'])
    srv.failing = null
    await push()
    expect(ids(srv.doc().workouts)).toEqual(['old', 'w2'])
  })
})

describe('without a connection', () => {
  it('a backup merged in after a reset stays, and what the reset took stays gone', async () => {
    const srv = await inStep(profile(workout('w1'), workout('w2')))
    srv.failing = OFFLINE
    useStore.getState().resetEverything()
    const backup = profile(workout('w1'), workout('old'))
    const asked = await useStore.getState().importConflict(backup)
    expect(asked).toMatchObject({ workouts: 0, heard: false })
    useStore.getState().importBackup(backup, { merge: true, asked })
    await Promise.resolve()
    await open()
    srv.failing = null
    await push()
    expect(ids(srv.doc().workouts)).toEqual(['old', 'w1'])
    expect(here()).toEqual(['old', 'w1'])
  })
})

it('a backup from before an exercise was merged into another one brings its workouts in as that one', async () => {
  const lift = (id, n, ex) => ({ ...workout(id, n), entries: [{ id: ex, sets: [{ w: 60, r: 5, done: true }] }] })
  const own = { id: 'my-bench', n: 'My bench', bp: 'chest', eq: 'barbell', custom: true }
  const before = { ...profile(lift('w1', 1, 'my-bench'), lift('w2', 2, 'my-bench')), customEx: [own] }
  const srv = await inStep({ ...before, workouts: before.workouts.slice(0, 1) })
  useStore.getState().update(s => { mergeExercise(s, 'my-bench', '0025') })
  const asked = await useStore.getState().importConflict(before)
  useStore.getState().importBackup(before, { merge: true, asked })
  await push()
  expect(srv.doc().workouts.map(w => w.entries[0].id)).toEqual(['0025', '0025'])
  expect(srv.doc().customEx ?? []).toEqual([])
})
