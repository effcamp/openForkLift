// @vitest-environment happy-dom
/* A list, a map and a setting that nothing but one line in core/synced.ts knows of (#502): an edit of them reaches the server
   and another device, they are in a backup and come back from it, a sign-in counts them, and what is broken in them is
   set aside. What a token may read of them is in services/api/test/tokens.test.js. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))
// Each device loads its modules anew; what is declared stands in all of them.
vi.mock('@forklift/core/synced', async original => {
  const real = await original()
  Object.assign(real.SYNCED, {
    injuries: { list: true, token: 'workouts' },
    exMoods: { map: true, token: 'none' },
    restBell: { setting: 'bell' },
  })
  return real
})

import { twoDevices } from './two-devices.test-helper.js'
import { listSetAside } from '../lib/set-aside.ts'
import { recordServer } from './record-server.test-helper.js'
import { openStore, putSave, saved, savedCopy } from '../test/utils/saved.ts'

let clock, a, b, server, dev
const FIRST = { injuries: [{ id: 'knee', side: 'left' }, { id: 'back' }], exMoods: { bench: { v: 'good', _ts: 1 } } }
beforeEach(async () => {
  clock = Date.UTC(2026, 11, 5, 12)
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  dev = await twoDevices(wire, () => clock, FIRST)
  ;({ a, b, server } = dev)
  server.posts.length = 0
})
afterEach(() => { dev.close(); vi.restoreAllMocks() })
const edit = async (d, mut) => { clock += 60_000; await d.update(mut) }
const settle = async () => { for (let i = 0; i < 3; i++) for (const d of [a, b]) { clock += 10_000; await d.pull() } }
const same = () => { for (const k of ['injuries', 'exMoods', 'restBell']) { expect(a.S[k], k).toEqual(server.doc()[k]); expect(b.S[k], k).toEqual(a.S[k]) } }

it('an empty profile has them, and a default is not sent', async () => {
  const { DEF } = await import('./profile/defaults.ts')
  expect(DEF).toMatchObject({ injuries: [], exMoods: {}, restBell: 'bell' })
  dev.close()
  server = recordServer({ mockImplementation: f => { wire.answer = f } })
  putSave({ owner: 'me', S: { ...DEF, exMoods: FIRST.exMoods }, sync: null })
  const store = await openStore()
  store.setState({ user: { id: 'me' }, ready: true })
  await store.getState().pushState()
  expect(server.sent().map(e => e.kind + ':' + e.id)).toEqual(['map_entry:exMoods:bench'])
})

it('two devices that edit, add, delete and reorder apart end up with all of it, in one order', async () => {
  a.link = 'down'
  await edit(a, S => { S.injuries = [{ id: 'wrist' }, ...S.injuries]; S.exMoods.squat = { v: 'bad', _ts: 2 }; S.restBell = 'gong' })
  await edit(b, S => { S.injuries.find(x => x.id === 'knee').side = 'right'; S.injuries = S.injuries.filter(x => x.id !== 'back') })
  await b.push()
  a.link = 'up'
  await settle()
  expect(a.S.injuries).toEqual([{ id: 'wrist' }, { id: 'knee', side: 'right' }])
  expect(a.S).toMatchObject({ exMoods: { bench: { v: 'good' }, squat: { v: 'bad' } }, restBell: 'gong' })
  same()
  // Each item by itself, with a place.
  expect(server.sent().filter(e => e.kind === 'map_entry').map(e => [e.id, !!e.deleted, e.ord !== undefined]).sort()).toEqual([
    ['exMoods:squat', false, false], ['injuries:back', true, true], ['injuries:knee', false, true], ['injuries:wrist', false, true],
  ])
  await edit(b, S => { S.injuries.reverse() })
  await b.push()
  await settle()
  expect(a.S.injuries.map(x => x.id)).toEqual(['knee', 'wrist'])
  same()
})

it('a backup has them, and brings them back, replaced or merged', async () => {
  const backup = JSON.parse(JSON.stringify(a.S))
  await edit(a, S => { S.injuries = [{ id: 'knee', side: 'both' }, { id: 'new' }]; S.exMoods = {} })
  await a.push()
  clock += 60_000
  await a.on(async s => { s.importBackup(backup, { merge: true, asked: await s.importConflict(backup) }) })
  await settle()
  expect(a.S.injuries).toEqual([{ id: 'knee', side: 'both' }, { id: 'new' }, { id: 'back' }])
  expect(a.S.exMoods).toEqual(FIRST.exMoods)
  // The one that did not go in was written by somebody: it is kept.
  expect(await a.on(() => listSetAside('me').pieces.map(p => p.key))).toEqual(['map_entry:injuries:knee'])
  same()
  clock += 60_000
  await a.on(async s => { s.importBackup(backup, { asked: await s.importConflict(backup) }) })
  await settle()
  expect(a.S.injuries).toEqual(FIRST.injuries)
  same()
})

it('a broken one is set aside and comes back, and is no deletion', async () => {
  await a.on(async () => { const S = savedCopy(); S.injuries[0] = { side: 'left' }; S.restBell = { no: 1 }; putSave({ S }) })
  await a.restart()
  await settle()
  expect(server.sent()).toEqual([])
  expect(a.S.injuries).toEqual(FIRST.injuries)
  same()
})

it('an update that comes with them reads everything once: the version before took the list for a map', async () => {
  await a.on(async () => {
    const { S, sync } = saved()
    const { restBell: _, exMoods: __, ...rest } = S
    putSave({ knows: 'workouts[]', S: { ...rest, injuries: { back: S.injuries[1], knee: S.injuries[0] } }, sync })
  })
  await a.restart()
  await settle()
  expect(server.sent()).toEqual([])
  expect(a.S.injuries).toEqual(FIRST.injuries)
  same()
})
