// @vitest-environment happy-dom

/* A row of the copy in localStorage that lost its id, or part of itself (#489): the damage is no edit and no deletion.
   What the server has stays there and comes back, and what was really edited or deleted here still goes out. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('../lib/api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { twoDevices } from './two-devices.test-helper.js'
import { listSetAside } from '../lib/set-aside.ts'
import { SAVE, putOldSave, putSave, saved, savedCopy } from '../test/utils/saved.ts'

const workout = (id, note, day) => ({ id, d: '2026-12-0' + day, start: day, end: day + 1, entries: [], note })
const shown = S => S.workouts.map(w => [w.id, w.note])

let clock, dev, a, b, server
let refuse = () => false // which keys there is no room for
beforeEach(async () => {
  clock = Date.UTC(2026, 11, 5, 12)
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  const set = localStorage.setItem.bind(localStorage)
  vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
    if (refuse(k, v)) throw new DOMException('quota', 'QuotaExceededError')
    set(k, v)
  })
  dev = await twoDevices(wire, () => clock, {
    workouts: [workout('w1', 'one', 1), workout('w2', 'two', 2), workout('w3', 'three', 3)],
    routines: [{ id: 'r1', name: 'Push', ex: [] }],
    bodyweight: [{ d: '2026-12-01', w: 80, t: 7 }],
  })
  ;({ a, b, server } = dev)
  server.posts.length = 0
})
afterEach(() => { refuse = () => false; dev.close(); vi.restoreAllMocks() })

const edit = async (d, mut) => { clock += 60_000; await d.update(mut) }
const offline = async run => { a.link = 'down'; await run(); a.link = 'up' }
const note = (id, text) => S => { S.workouts.find(w => w.id === id).note = text }
const remove = id => S => { S.workouts = S.workouts.filter(w => w.id !== id) }
/** Device a's saved copy damaged while the app was closed, and the app started on it. `older`: what the sync knows
    as it was before the last change. A version up to v0.65 left that, when it was closed between its two writes. */
const damage = async (mut, { older, full } = {}) => {
  await a.on(async () => {
    const S = savedCopy()
    mut(S)
    if (older) putOldSave({ ...saved(), S, sync: JSON.parse(older) })
    else putSave({ S })
    if (full) refuse = k => k === SAVE
  })
  await a.restart()
}
const settle = async () => {
  for (let i = 0; i < 3; i++) for (const d of [a, b]) { clock += 10_000; await d.pull() }
  expect(a.S.workouts).toEqual(server.doc().workouts)
  expect(b.S.workouts).toEqual(server.doc().workouts)
}
const deletions = () => server.sent().filter(c => c.deleted).map(c => c.id)
const ALL = [['w1', 'one'], ['w2', 'two'], ['w3', 'three']]

const ways = {
  'is null': S => { S.workouts[1] = null },
  'has nothing to tell it by': S => { S.workouts[1] = { note: 'two' } },
  'of every list': S => { S.workouts[1] = null; S.routines[0] = {}; S.bodyweight[0] = { w: 80 } },
}

describe('a row that lost its id', () => {
  for (const [way, mut] of Object.entries(ways)) it(way + ': nothing is sent, and the record comes back', async () => {
    const was = server.doc()
    await damage(mut)
    await settle()
    expect(server.sent()).toEqual([])
    expect(a.S.workouts).toEqual(was.workouts)
    expect(a.S.routines).toEqual(was.routines)
    expect(a.S.bodyweight).toEqual(was.bodyweight)
  })

  it('and an edit made before the first sync deletes nothing either', async () => {
    a.link = 'down'
    await damage(ways['is null'])
    await edit(a, note('w3', 'mine'))
    await a.restart()
    a.link = 'up'
    await a.push()
    await settle()
    expect(deletions()).toEqual([])
    expect(shown(server.doc())).toEqual([['w1', 'one'], ['w2', 'two'], ['w3', 'mine']])
  })

  it('still has its day: the record it was comes back beside it', async () => {
    await damage(S => { delete S.workouts[1].id })
    await settle()
    expect(deletions()).toEqual([])
    expect(shown(server.doc())).toEqual(expect.arrayContaining(ALL))
  })

  it('a workout deleted here still goes, and unsent edits are kept', async () => {
    await offline(async () => {
      await edit(a, remove('w1'))
      await edit(a, note('w3', 'mine'))
      await edit(a, S => { S.workouts.push(workout('w4', 'new', 4)) })
      await damage(S => { S.workouts[0] = null })
    })
    await settle()
    expect(deletions()).toEqual(['w1'])
    expect(shown(server.doc())).toEqual([['w2', 'two'], ['w3', 'mine'], ['w4', 'new']])
  })

  it('an edit of it that waited cannot be told from the damage: the server\'s comes back', async () => {
    await offline(async () => {
      await edit(a, note('w2', 'not sent'))
      await damage(ways['is null'])
    })
    await settle()
    expect(deletions()).toEqual([])
    expect(shown(server.doc())).toEqual(ALL)
  })

  it('an earlier version had it on its way: that is kept aside', async () => {
    const older = { ...server.inStepBefore('me'), inflight: [{ opId: 'x', kind: 'workout', id: 'w2', baseVersion: 1, at: clock, data: workout('w2', 'on its way', 2) }] }
    await offline(async () => { await damage(ways['is null'], { older: JSON.stringify(older) }) })
    await settle()
    expect(deletions()).toEqual([])
    expect(shown(server.doc())).toEqual(ALL)
    expect(await a.on(() => listSetAside('me').pieces.map(p => p.data?.note))).toContain('on its way')
  })

  it('and what the sync knows is older than the copy: nothing is deleted, the edit goes out', async () => {
    await offline(async () => {
      const older = await a.on(() => JSON.stringify(server.inStepBefore('me')))
      await edit(a, note('w3', 'mine'))
      await damage(ways['is null'], { older })
    })
    await settle()
    expect(deletions()).toEqual([])
    expect(shown(server.doc())).toEqual([['w1', 'one'], ['w2', 'two'], ['w3', 'mine']])
  })

  // With what the sync knows older than the copy, and from before the edits had times.
  for (const [when, before] of [['older', x => x], ['untimed', x => JSON.stringify({ ...JSON.parse(x), edits: undefined })]])
    for (const [how, mut] of [
      ['no id', S => { delete S.workouts[1].id }],
      ['no id and no entries', S => { delete S.workouts[1].id; delete S.workouts[1].entries }],
      ['a garbled id and nothing else', S => { S.workouts[1] = { id: 'w2x' } }],
    ]) it(`has ${String(how)}, what the sync knows is ${String(when)}`, async () => {
      await offline(async () => {
        const older = before(await a.on(() => JSON.stringify(server.inStepBefore('me'))))
        await edit(a, note('w3', 'mine'))
        await damage(mut, { older })
      })
      await settle()
      expect(deletions()).toEqual([])
      expect(shown(server.doc())).toEqual(expect.arrayContaining([['w1', 'one'], ['w2', 'two'], ['w3', 'mine']]))
    })

  it('was the first of two of one day: the other does not take its place', async () => {
    await edit(b, S => { S.bodyweight = [{ d: '2026-12-02', w: 80 }, { d: '2026-12-02', w: 82 }] })
    await b.push()
    await settle()
    const bodyweight = server.doc().bodyweight
    expect(bodyweight[0].ins).toHaveLength(2)
    server.posts.length = 0
    await damage(S => { S.bodyweight[0].ins[0] = null })
    await settle()
    expect(server.sent()).toEqual([])
    expect(server.doc().bodyweight).toEqual(bodyweight)
    expect(a.S.bodyweight).toEqual(bodyweight)
  })

  it('in a profile from before the edits had times', async () => {
    await offline(async () => {
      await edit(a, note('w3', 'mine'))
      const older = await a.on(() => JSON.stringify({ ...server.inStepBefore('me'), edits: undefined }))
      await damage(ways['is null'], { older })
    })
    await settle()
    expect(deletions()).toEqual([])
    expect(shown(server.doc())).toEqual([['w1', 'one'], ['w2', 'two'], ['w3', 'mine']])
  })

  it('and there is no room to note it', async () => {
    await damage(ways['is null'], { full: true })
    await a.pull()
    expect(shown(a.S)).toEqual(ALL)
    refuse = () => false
    await a.restart()
    await settle()
    expect(deletions()).toEqual([])
    expect(shown(server.doc())).toEqual(ALL)
  })
})

describe('part of a record the sync does not know yet', () => {
  const day = (w, more) => S => { S.bodyweight = [...S.bodyweight, { d: '2026-12-05', w, ...more }] }
  /** Both devices weigh in on the same day; the row of device a, which has not sent it, loses its readings. */
  const both = async (opts = {}) => {
    a.link = 'down'
    const older = opts.older && await a.on(() => JSON.stringify(server.inStepBefore('me')))
    await edit(b, day(81, { ins: [{ id: 'i1', w: 81 }] }))
    await b.push()
    await edit(a, day(70, { ins: [{ id: 'i2', w: 70 }] }))
    await damage(S => { S.bodyweight.at(-1).ins = [null]; opts.mut?.(S) }, { older })
    a.link = 'up'
    await settle()
  }
  const last = S => S.bodyweight.at(-1)

  it('does not win over the server\'s', async () => {
    await both()
    expect(last(server.doc())).toMatchObject({ w: 81, ins: [{ id: '2026-12-05.i1', w: 81 }] })
    expect(last(a.S)).toEqual(last(server.doc()))
  })
  it('nor when what the sync knows is older than the copy', async () => {
    await both({ older: true })
    expect(last(server.doc())).toMatchObject({ w: 81 })
  })
  it('nor when it goes by another name since', async () => {
    a.link = 'down'
    await edit(b, day(85))
    await b.push()
    await edit(a, day(70, { t: 9 }))
    await damage(S => { S.bodyweight.at(-1).t = 'x' })
    a.link = 'up'
    await settle()
    expect(server.doc().bodyweight.map(x => x.w)).toEqual([80, 85])
  })
  it('goes nowhere when nothing is left of it, and what there was is set aside', async () => {
    await offline(async () => {
      await edit(a, day(70, { ins: [{ id: 'i2', w: 70 }] }))
      await damage(S => { S.bodyweight.at(-1).ins = [null] })
    })
    await settle()
    expect(last(server.doc())).toMatchObject({ d: '2026-12-01', w: 80 })
    expect(await a.on(() => listSetAside('me').pieces.map(p => p.data))).toContainEqual({ d: '2026-12-05', w: 70, ins: [null] })
  })
})

describe('what is not damage', () => {
  it('a weigh-in given another time, an earlier version closed before its save was numbered', async () => {
    await offline(async () => {
      await edit(a, S => { S.bodyweight = [{ ...S.bodyweight[0], ins: [{ ...S.bodyweight[0].ins[0], t: 8 }], t: 8 }] })
      await a.on(() => putOldSave(saved()))
      await a.restart()
    })
    await settle()
    expect(server.doc().bodyweight).toMatchObject([{ d: '2026-12-01', w: 80, t: expect.any(Number), ins: [{ w: 80 }] }])
    expect(server.doc().bodyweight[0].t).not.toBe(7)
  })

  it('routines in another order keep the time of that, in a profile from before the edits had times', async () => {
    await edit(b, S => { S.routines = [...S.routines, { id: 'r2', name: 'Pull', ex: [] }] })
    await b.push()
    await settle()
    server.posts.length = 0
    await offline(async () => {
      await edit(a, S => { S.routines = [...S.routines].reverse() })
      const older = await a.on(() => JSON.stringify({ ...server.inStepBefore('me'), edits: undefined }))
      await damage(ways['is null'], { older })
    })
    await settle()
    expect(server.sent().map(c => c.kind)).toEqual(['routine'])
    expect(server.sent()[0]).toMatchObject({ at: 0, movedAt: expect.any(Number) }) // only the place was edited
    expect(server.sent()[0].movedAt).toBeGreaterThan(0)
  })

  it('a workout logged with the storage full, and saved once there was room, after a start that had something to mend', async () => {
    await a.on(async () => {})
    const size = () => Object.entries(localStorage).reduce((n, [k, v]) => n + k.length + v.length, 0)
    await offline(async () => {
      await a.on(async () => {
        const S = savedCopy()
        S.workouts[1] = null
        putSave({ S })
      })
      const max = size() // full to the last byte
      refuse = (k, v) => size() - (localStorage.getItem(k)?.length ?? -k.length) + v.length > max
      await a.restart()
      await edit(a, S => { S.workouts.push(workout('w4', 'new', 4)) })
      refuse = () => false
      expect(await a.on(s => s.saveNow())).toBe(true)
      await a.restart()
      expect(shown(a.S)).toContainEqual(['w4', 'new'])
    })
    await settle()
    expect(deletions()).toEqual([])
    expect(shown(server.doc()).sort()).toEqual([...ALL, ['w4', 'new']])
  })
})
