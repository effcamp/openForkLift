// @vitest-environment happy-dom

/* Weigh-ins of the scale and of openScale's history in the real store: on the disk at once, on the server and on a
   second device after, each once; and what happens without a connection, after a kill, and with a full phone. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { allReadings, dayOf, readingsOf, removeWeighIn } from '@forklift/core/weigh-ins'

const wire = vi.hoisted(() => ({ answer: null }))
vi.mock('./api.ts', async () => {
  const api = (...a) => wire.answer(...a)
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('../store/useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { twoDevices } from '../store/two-devices.test-helper.js'
import { SAVE } from '../test/utils/saved.ts'

const MIN = 60_000
const T = Date.UTC(2026, 10, 2, 12)
const values = { fat: 20.4, water: 57.1, ohm: 500 }

let clock, dev, a, b, server, saves
let full = false
/** How many of each there were. */
const counts = did => Object.fromEntries(['added', 'completed', 'known', 'removed', 'refused'].map(k => [k, did[k].length ?? did[k]]))
/** The app on device a is killed and opened again. */
const reopened = async () => {
  await a.restart()
  await a.on(async () => { saves = await import('./scale-saves.ts') })
}
beforeEach(async () => {
  clock = T
  full = false
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  const set = localStorage.setItem.bind(localStorage)
  vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
    if (full && k === SAVE) throw new DOMException('quota', 'QuotaExceededError')
    set(k, v)
  })
  dev = await twoDevices(wire, () => clock, { unit: 'lb', bodyweight: [] })
  ;({ a, b, server } = dev)
  await reopened()
})
afterEach(() => { full = false; dev.close(); vi.restoreAllMocks() })

const flat = S => allReadings(S.bodyweight).map(r => [r.d, r.w, readingsOf(S.bodyweight.find(b => b.d === r.d)).find(x => x.id === r.id)?.body ?? null])
const settle = async () => {
  for (let i = 0; i < 3; i++) for (const d of [a, b]) { clock += 10_000; await d.pull() }
  expect(flat(b.S)).toEqual(flat(a.S))
  expect(flat(server.doc())).toEqual(flat(a.S))
}
const weighIn = (kg = 80.35, more = {}) =>
  a.on(async () => {
    const { did, saved } = saves.saveWeighIn({ t: clock, kg, src: 'scale', values, ...more }, true)
    return { did, ok: await saved }
  })

describe('a weigh-in from the scale', () => {
  it('is one reading with its values, in the profile’s pounds, on the server and on the other device', async () => {
    expect((await weighIn()).ok).toBe(true)
    await settle()
    expect(flat(b.S)).toEqual([[dayOf(T), 177.1, values]])
    expect(b.S.bodyComp ?? {}).toEqual({})
  })

  it('is there after a kill right away, without a connection, and goes out once', async () => {
    a.link = 'down'
    await weighIn()
    await reopened()
    expect(flat(a.S)).toEqual([[dayOf(T), 177.1, values]])
    a.link = 'deaf' // it arrives, and the answer is lost
    await a.push()
    a.link = 'up'
    await settle()
    expect(flat(b.S)).toHaveLength(1)
  })

  it('stays deleted, whichever device deleted it, also when the health hub or openScale brings it', async () => {
    const at = clock
    await weighIn()
    await settle()
    clock += MIN
    await b.update(S => removeWeighIn(S, dayOf(at), S.bodyweight[0].ins?.[0]?.id ?? readingsOf(S.bodyweight[0])[0].id))
    await settle()
    expect(flat(a.S)).toEqual([])
    const did = await a.on(async () => saves.importWeighIns([{ t: at + 20_000, kg: 80.3, src: 'openscale', values }]))
    expect(counts(did)).toMatchObject({ added: 0, removed: 1 })
    await a.on(async () => {
      const { mergeWeighIns } = await import('./health-read.ts')
      a.useStore.getState().update(S => {
        mergeWeighIns(S, [{ id: 'h', ms: at + 30_000, kg: 80.3, src: 'com.example' }], {})
      })
    })
    await settle()
    expect(flat(a.S)).toEqual([])
  })

  it('is gone everywhere after an Undo, and back after "Save it"', async () => {
    const at = clock
    const { did } = await weighIn()
    await settle()
    await a.on(() => saves.undoWeighIns([did], clock))
    await settle()
    expect(flat(b.S)).toEqual([])
    await weighIn(80.35, { t: at })
    await settle()
    expect(flat(b.S)).toEqual([[dayOf(at), 177.1, values]])
  })

  it('says when there was no room, keeps it for the next try, and is then one', async () => {
    full = true
    const at = clock
    expect((await weighIn()).ok).toBe(false)
    full = false
    expect((await weighIn(80.35, { t: at })).ok).toBe(true)
    await reopened()
    await settle()
    expect(flat(b.S)).toHaveLength(1)
  })
})

describe('openScale’s history', () => {
  const DAY = 86_400_000
  const history = Array.from({ length: 1000 }, (_, i) => ({
    t: Date.UTC(2023, 0, 1, 12) + i * DAY,
    kg: 80 + (i % 7) / 10,
    src: 'openscale',
    values: { fat: 20 + (i % 5) / 10, water: 55 }
  }))
  const bringIn = () => a.on(() => saves.importWeighIns(history))

  it('comes as readings, on both devices, and a second time adds nothing', async () => {
    expect(counts(await bringIn())).toMatchObject({ added: 1000, completed: 0 })
    await settle()
    expect(b.S.bodyweight).toHaveLength(1000)
    expect(flat(b.S)[3]).toEqual(['2023-01-04', 177, { fat: 20.3, water: 55 }])
    const at = server.cursor()
    expect(counts(await bringIn())).toMatchObject({ added: 0, completed: 0, known: 1000 })
    await settle()
    expect(server.cursor()).toBe(at)
  }, 60_000)

  it('goes out whole after a kill without a connection', async () => {
    a.link = 'down'
    await bringIn()
    await reopened()
    expect(a.S.bodyweight).toHaveLength(1000)
    a.link = 'up'
    await settle()
    expect(b.S.bodyweight).toHaveLength(1000)
  }, 60_000)

  it('leaves nothing of it when there is no room, in memory, on the disk or on the server', async () => {
    await weighIn()
    await settle()
    const was = flat(a.S)
    await a.on(async () => {}) // its storage in place first
    full = true
    await expect(bringIn()).rejects.toThrow('not saved')
    full = false
    expect(flat(a.S)).toEqual(was)
    await settle()
    expect(flat(server.doc())).toEqual(was)
    await reopened()
    expect(flat(a.S)).toEqual(was)
    // Nor does it count as deleted: it can be brought in once there is room.
    expect(counts(await bringIn())).toMatchObject({ added: 1000 })
  }, 60_000)

  it('shows what would come and changes nothing', async () => {
    const was = JSON.stringify(a.S)
    expect(counts(await a.on(async () => saves.previewImport(history)))).toMatchObject({ added: 1000 })
    expect(JSON.stringify(a.S)).toBe(was)
  })
})
