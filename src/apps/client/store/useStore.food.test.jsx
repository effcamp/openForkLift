// @vitest-environment happy-dom

/* The food that waits on this device (lib/food-waiting.ts) and whose it is: it counts at a sign-out, stays with the
   account that logged it, and is never sent as another (#502, step 7a). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ food: null }))
vi.mock('../lib/api.ts', async real => {
  const api = vi.fn()
  const { fakeTrpcFetch, trpcOverRest } = await import('../test/utils/trpc.ts')
  const [food, rest] = [fakeTrpcFetch((path, input) => wire.food(path, input)), trpcOverRest(api)]
  const trpcFetch = (url, init) => (url.includes('/food.') ? food : rest)(url, init)
  return { ...(await real()), api, trpcFetch, setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { aFood } from '../test/utils/food-fixtures.ts'
import { DEF } from './profile/defaults.ts'
import { listSetAside } from '../lib/set-aside.ts'
import { recordServer } from './record-server.test-helper.js'
import { reopen, saved, useStore } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const [ANN, BOB] = [{ id: 'ann', name: 'Ann' }, { id: 'bob', name: 'Bob' }]
const workout = id => ({ id, d: '2026-12-01', start: 1, end: 2, entries: [{ id: '0025', sets: [{ w: 50, r: 5, done: true }] }] })
const entry = name => ({ date: '2026-12-14', mealSlot: 'breakfast', amount: 1, unit: 'serving', custom: { name, nutrients: {} } })

let online, got, F
/** The food stores of the app that is open now. */
async function stores() {
  const [food, pantry, details, waiting] = await Promise.all(
    ['./useFood.ts', './usePantry.ts', './useFoodDetails.ts', '../lib/food-waiting.ts'].map(f => import(f))
  )
  return { ...food, ...pantry, ...details, ...waiting }
}
async function start(part) {
  await reopen(part)
  F = await stores()
  useStore.setState({ ready: true })
}
const quiet = () => new Promise(r => { setTimeout(r, 30) })
const signIn = async (who, answer = true) => {
  useStore.getState().setUser(who, { adopt: true })
  await useStore.getState().adoptProfile(async () => answer)
  await quiet()
}
const names = () => got.map(([who, what]) => who + ': ' + what)
const waits = () => F.useFoodWaiting.getState().count

beforeEach(async () => {
  localStorage.clear()
  api.mockReset()
  recordServer(api, { ...clone(DEF), unit: 'kg', workouts: [workout('w1')] }, { fallback: async () => ({ ok: true }) })
  online = true
  got = []
  wire.food = (path, input) => {
    if (!online) throw new TypeError('Failed to fetch')
    const who = useStore.getState().user?.id ?? 'nobody'
    if (path === 'food.diary.add') { got.push([who, input.custom.name]); return { entry: { id: 'e' + got.length, date: input.date } } }
    if (path === 'food.pantry.put') { got.push([who, 'pantry']); return { was: 'new', food: null, barcode: null } }
    if (path === 'food.foods.note') { got.push([who, input.note]); return { note: input.note, pictures: [] } }
    return {}
  }
  await start()
})
afterEach(() => { useStore.setState({ user: null, ready: false }); localStorage.clear() })

it('counts what waits of the diary, the pantry and the notes, and sends it before a sign-out asks', async () => {
  await signIn(ANN)
  online = false
  await F.diary.add(entry('Egg'))
  await F.pantry.put({ food: aFood(1, 'Oats') })
  await F.foodDetails.note('f1', 'salty')
  expect(useStore.getState().sync.status).toBe('ok')
  expect(useStore.getState().unsyncedChanges()).toEqual({ owed: true, count: 0, food: 3 })
  expect(await useStore.getState().signOut()).toEqual({ owed: true, count: 0, food: 3 })
  expect(useStore.getState().user).toMatchObject(ANN)
  online = true
  expect(await useStore.getState().signOut()).toEqual({ owed: false })
  expect(names().toSorted()).toEqual(['ann: Egg', 'ann: pantry', 'ann: salty'])
  expect(saved().stashes).toEqual({})
})

it('waits for its own account after a sign-out, however many others sign in, and goes once', async () => {
  await signIn(ANN)
  online = false
  await F.diary.add(entry('Egg'))
  expect(await useStore.getState().signOut({ force: true })).toEqual({ owed: true, count: 0, food: 1, stashed: true })
  // the copy itself was in step: a shared device keeps no more of it than it has to
  expect(Object.values(saved().stashes).map(e => e.state.workouts)).toEqual([[]])
  expect(await useStore.getState().keptChanges()).toMatchObject([{ uid: 'ann', name: 'Ann', food: 1 }])
  online = true
  await signIn(BOB)
  expect([waits(), F.useFood.getState().outbox, useStore.getState().unsyncedChanges()]).toEqual([0, [], { owed: false, count: 0 }])
  await start() // also after a restart
  await F.sendFood()
  await F.flushOutbox()
  expect(names()).toEqual([])
  await useStore.getState().signOut()
  await signIn(ANN)
  expect(names()).toEqual(['ann: Egg'])
  expect([waits(), await useStore.getState().keptChanges()]).toEqual([0, []])
})

it('a sign-out leaves no copy of what the person calls foods', async () => {
  await signIn(ANN)
  localStorage.setItem(F.CALLED_KEY, JSON.stringify({ whose: F.foodOwner(), items: [] }))
  await useStore.getState().signOut()
  expect(localStorage.getItem(F.CALLED_KEY)).toBeNull()
})

it('another account signing in over a live one leaves it its food', async () => {
  await signIn(ANN)
  online = false
  await F.diary.add(entry('Egg'))
  online = true
  await signIn(BOB)
  await F.flushOutbox()
  expect(names()).toEqual([])
  expect(await useStore.getState().keptChanges()).toMatchObject([{ uid: 'ann', food: 1 }])
})

it('is not sent while its session is over, and still says that it waits for it', async () => {
  await signIn(ANN)
  online = false
  await F.diary.add(entry('Egg'))
  online = true
  useStore.getState().setUser(null)
  await F.flushOutbox()
  expect([names(), waits()]).toEqual([[], 1])
  await signIn(ANN)
  expect(names()).toEqual(['ann: Egg'])
})

it('what is on its way as another account signs in leaves the list it came from, and touches no other', async () => {
  await signIn(ANN)
  online = false
  for (const name of ['Egg', 'Ham']) await F.diary.add(entry(name))
  let answer
  const { food } = wire
  wire.food = async (path, input) => { if (path === 'food.diary.add') await new Promise(r => { answer = r }); return food(path, input) }
  online = true
  void F.flushOutbox()
  await vi.waitFor(() => expect(answer).toBeTruthy())
  const first = answer
  useStore.getState().setUser(BOB)
  wire.food = food
  online = false
  await F.diary.add(entry('Bread'))
  online = true
  first()
  await quiet()
  expect(names().toSorted()).toEqual(['bob: Bread', 'bob: Egg']) // the fake names who is signed in as it answers
  expect(F.useFood.getState().outbox).toEqual([])
  got = []
  useStore.getState().setUser(ANN)
  await quiet()
  expect(names()).toEqual(['ann: Ham'])
})

it('food logged as one whose request fails after another signed in waits for the first', async () => {
  await signIn(ANN)
  let fail
  const { food } = wire
  wire.food = (path, input) => (path === 'food.diary.add' ? new Promise((_, no) => { fail = () => no(new TypeError('Failed to fetch')) }) : food(path, input))
  const logged = F.diary.addMany([entry('Egg'), entry('Ham')])
  await vi.waitFor(() => expect(fail).toBeTruthy())
  useStore.getState().setUser(BOB)
  wire.food = food
  fail()
  await logged
  await quiet()
  expect([names(), waits()]).toEqual([[], 0])
  useStore.getState().setUser(ANN)
  await quiet()
  expect(names()).toEqual(['ann: Egg', 'ann: Ham'])
})

it('removed in Settings, the food kept for an account goes too', async () => {
  await signIn(ANN)
  online = false
  await F.diary.add(entry('Egg'))
  await useStore.getState().signOut({ force: true })
  const [{ server, uid, at }] = await useStore.getState().keptChanges()
  expect(await useStore.getState().dropKept(server, uid, at)).toBe(true)
  online = true
  await signIn(ANN)
  expect(names()).toEqual([])
})

const waiting = name => ({ op: 'add', key: 'k-' + name, name, body: entry(name), at: 1 })
it.each([
  ['the account this device is of', ANN, ['ann: Egg', 'ann: Ham'], 0],
  ['nobody, so that it is kept aside', null, [], 1]
])('what waited under an older version is of %s', async (_n, user, sent, aside) => {
  const S = useStore.getState().S
  localStorage.clear()
  localStorage.setItem('forklift_food_outbox', JSON.stringify([waiting('Egg')]))
  await start({ S, user, owner: user?.id ?? '' })
  await quiet() // the first is sent
  if (user) localStorage.setItem(F.listKey('outbox'), JSON.stringify([...F.useFood.getState().outbox, waiting('Ham')]))
  if (user) await start()
  await signIn(ANN)
  expect(names()).toEqual(sent)
  expect(listSetAside('ann').pieces.map(p => p.data.name)).toEqual(aside ? ['Egg'] : [])
  expect(localStorage.getItem('forklift_food_outbox')).toBeNull()
})

it.each([
  ['"Add them" sends what a guest logged', true, true, ['ann: Egg'], []],
  ['"Keep profile as is" keeps it aside', true, false, [], ['Egg']],
  ['with nothing to ask, it is sent', false, false, ['ann: Egg'], []]
])('%s', async (_n, trained, answer, sent, aside) => {
  online = false
  await F.diary.add(entry('Egg'))
  if (trained) useStore.getState().update(S => { S.workouts = [workout('g1')] })
  online = true
  await F.flushOutbox()
  expect(names()).toEqual([])
  await signIn(ANN, answer)
  expect(names()).toEqual(sent)
  expect(listSetAside('ann').pieces.map(p => p.data.name)).toEqual(aside)
  expect(waits()).toBe(0)
})

it('one that cannot be sent is set aside, and the others go', async () => {
  await signIn(ANN)
  const whose = F.foodOwner()
  await useStore.getState().signOut()
  const good = { id: 'p1', op: 'put', foodId: 'f1', food: aFood(1, 'Oats'), at: 1 }
  localStorage.setItem(F.listKey('pantry', whose), JSON.stringify([good, { ...good, id: 'p2', food: { name: 'Half' } }]))
  await signIn(ANN)
  await useStore.getState().syncNow()
  await quiet()
  expect(names()).toEqual(['ann: pantry'])
  expect(useStore.getState().unsyncedChanges()).toEqual({ owed: false, count: 0 })
  expect(listSetAside('ann').pieces.map(p => p.data.id)).toEqual(['p2'])
})

it('a guest’s that an app killed at the answer still has is set aside at the next start', async () => {
  await signIn(ANN)
  localStorage.setItem(F.listKey('outbox', F.GUEST), JSON.stringify([waiting('Egg')]))
  await start()
  expect([names(), listSetAside('ann').pieces.map(p => p.data.name)]).toEqual([[], ['Egg']])
})
