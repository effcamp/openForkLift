// @vitest-environment happy-dom

/* No room for the copy any more (#453): what was saved before stays as it was, the copy and what the sync knows
   of the copy, together, so a restart goes on from there. An edit saved by then is not lost, and nothing is
   deleted on the server. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { twoDevices } from './two-devices.test-helper.js'
import { SAVE, putOldSave, saved, savedRecs } from '../test/utils/saved.ts'

const workout = (id, note, d = '2026-12-01') => ({ id, d, start: 1, end: 2, entries: [], note })
const shown = S => S.workouts.map(w => [w.id, w.note])

let clock, dev, a, b, server
let refuse = () => false // which keys there is no room for
beforeEach(async () => {
  clock = Date.UTC(2026, 11, 1, 12)
  refuse = () => false
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  const set = localStorage.setItem.bind(localStorage)
  vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
    if (refuse(k, v)) throw new DOMException('quota', 'QuotaExceededError')
    set(k, v)
  })
  dev = await twoDevices(wire, () => clock, { workouts: [workout('w1', 'first'), workout('w2', 'other', '2026-12-02')] })
  ;({ a, b, server } = dev)
  server.posts.length = 0
})
afterEach(() => { refuse = () => false; dev.close(); vi.restoreAllMocks() })

const note = (id, text) => S => { S.workouts.find(w => w.id === id).note = text }
/** Pulls arrive, pushes do not. */
const pullsOnly = async run => {
  const whole = wire.answer
  wire.answer = (path, opts) => { if (opts?.method === 'POST') throw new Error('offline'); return whole(path, opts) }
  await run()
  wire.answer = whole
}
const edit = async (d, mut) => { clock += 60_000; await d.update(mut) }
/** No room for the copy of device a while `run` runs. */
const noRoom = async run => {
  await a.on(async () => {}) // its storage in place first
  refuse = k => k === SAVE
  await run()
  refuse = () => false
}
const settle = async () => {
  for (let i = 0; i < 3; i++) for (const d of [a, b]) { clock += 10_000; await d.pull() }
  expect(a.S.workouts).toEqual(server.doc().workouts)
  expect(b.S.workouts).toEqual(server.doc().workouts)
}
const deletions = () => server.sent().filter(c => c.deleted).map(c => c.id)

describe('an edit saved while there was room, and not sent', () => {
  beforeEach(async () => {
    a.link = 'down'
    await edit(a, note('w1', 'mine'))
    a.link = 'up'
    await edit(b, S => { S.workouts.push(workout('w3', 'theirs', '2026-12-03')) })
    await b.push()
  })

  it('survives a sync the copy of which cannot be saved, and a restart', async () => {
    await noRoom(async () => {
      await pullsOnly(() => a.pull())
      expect(shown(a.S)).toEqual([['w1', 'mine'], ['w2', 'other'], ['w3', 'theirs']])
      await a.restart()
    })
    await settle()
    expect(shown(server.doc())).toEqual([['w1', 'mine'], ['w2', 'other'], ['w3', 'theirs']])
    expect(deletions()).toEqual([])
  })

  it('so does one made after the restart, and both keep their times', async () => {
    await noRoom(() => pullsOnly(() => a.pull()))
    await a.restart()
    await edit(b, note('w1', 'later'))
    await b.push()
    a.link = 'down'
    await edit(a, note('w2', 'after'))
    a.link = 'up'
    await settle()
    expect(shown(server.doc())).toEqual([['w1', 'later'], ['w2', 'after'], ['w3', 'theirs']])
  })

  it('and one on its way is not sent over a later one', async () => {
    a.link = 'deaf'
    await a.push()
    a.link = 'up'
    await noRoom(() => a.pull())
    await edit(b, S => { note('w1', 'later')(S); S.workouts = S.workouts.filter(w => w.id !== 'w2') })
    await b.pull()
    await a.restart()
    await settle()
    expect(shown(server.doc())).toEqual([['w1', 'later'], ['w3', 'theirs']])
  })
})

it('what the copy without room sent is not undone after a restart', async () => {
  await noRoom(async () => {
    await edit(a, S => { note('w1', 'mine')(S); S.workouts = S.workouts.filter(w => w.id !== 'w2'); S.workouts.push(workout('w3', 'new', '2026-12-03')) })
    await a.push()
    await a.restart()
  })
  expect(shown(a.S)).toEqual([['w1', 'first'], ['w2', 'other']])
  await settle()
  expect(shown(server.doc())).toEqual([['w1', 'mine'], ['w3', 'new']])
})

/* What the sync knows is read off the server here before the copy has it: saved then, without the copy, all that
   one lacks would count as deleted. */
describe('there is no room for a copy with the server\'s records in it', () => {
  it('"Merge them in" of a backup deletes nothing after a restart', async () => {
    await edit(b, S => { S.workouts.push(workout('w3', 'theirs', '2026-12-03')) })
    await b.push()
    await noRoom(async () => {
      await a.on(async s => {
        const backup = { ...s.S, workouts: [workout('w1', 'first'), workout('w0', 'backup', '2026-11-01')] }
        s.importBackup(backup, { mergeWith: await s.importConflict(backup) })
      })
      await a.restart()
    })
    await settle()
    expect(server.doc().workouts.map(w => w.id)).toEqual(expect.arrayContaining(['w1', 'w2', 'w3']))
    expect(deletions()).toEqual([])
  })

  it.each([['kept as it is', false], ['with what was here added', true]])('the profile signed in to, %s, loses nothing after a restart', async (_, add) => {
    await a.on(async () => {
      localStorage.clear()
      a.useStore.setState({ user: null, ready: false })
    })
    await a.restart()
    a.useStore.setState({ user: null })
    await edit(a, S => { S.workouts.push(workout('g1', 'guest', '2026-11-01')) })
    await a.on(async s => {
      s.setUser({ id: 'me' }, { adopt: true })
      await s.adoptProfile(async () => {
        clock += 1000
        a.useStore.getState().update(S => { S.restSec = 45 }) // with room still
        refuse = k => k === SAVE
        return add
      })
    })
    await a.restart()
    refuse = () => false
    await a.on(s => s.adoptProfile(async () => add)) // it asks again: the answer was not saved
    await settle()
    expect(server.doc().workouts.map(w => w.id)).toEqual(expect.arrayContaining(['w1', 'w2']))
    expect(deletions()).toEqual([])
  })
})

/* The browser stops there (components/NoRoom.tsx), and goes on once a save works. */
it('what could not be saved is, as soon as there is room, and is sent after a restart', async () => {
  a.link = 'down'
  await noRoom(async () => {
    await edit(a, S => { S.workouts.push(workout('n1', 'n1', '2026-12-04')) })
    expect(a.useStore.getState().unsaved).toBe(true)
    expect(await a.on(s => s.saveNow())).toBe(false)
  })
  expect(await a.on(s => s.saveNow())).toBe(true)
  expect(a.useStore.getState().unsaved).toBe(false)
  await a.restart()
  a.link = 'up'
  await settle()
  expect(server.doc().workouts.map(w => w.id)).toEqual(['w1', 'w2', 'n1'])
})

/* A version up to v0.65 stopped between the two writes of an edit, or without room for the second: the copy has it, and
   what the sync knew does not say when it was made. */
describe('an edit the time of which was not saved', () => {
  beforeEach(async () => {
    a.link = 'down'
    const before = await a.on(() => savedRecs())
    await edit(a, note('w1', 'mine'))
    await a.on(() => putOldSave({ ...saved(), sync: before }))
    await a.restart()
  })
  it('does not win over a later one by an edit made after the restart', async () => {
    await edit(b, note('w1', 'later'))
    await b.push()
    await edit(a, note('w2', 'after'))
    a.link = 'up'
    await settle()
    expect(shown(server.doc())).toEqual([['w1', 'later'], ['w2', 'after']])
  })
  it('nor by one made before the next restart, and is sent all the same', async () => {
    await edit(a, note('w2', 'after'))
    await a.restart()
    a.link = 'up'
    await settle()
    expect(shown(server.doc())).toEqual([['w1', 'mine'], ['w2', 'after']])
    const at = id => server.sent().find(c => c.id === id).at
    expect(at('w2') - at('w1')).toBe(60_000)
  })
})
