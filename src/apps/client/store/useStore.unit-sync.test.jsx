// @vitest-environment happy-dom

/* QA, v1.3.9 (t9): Settings → kg to lb → "Convert the numbers" on one device while another,
   still in kg, logs a weigh-in. The server ended with kg numbers under the lb label (55 kg became
   121.5 kg). Now the conversion goes to the server at once, and a device still in kg that pulls a
   converting switch converts its own copy first, so what it logged in kg goes up in lb. A switch
   that only changes the label relabels, and the running workout follows the profile's unit. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { DEF, useStore } from './useStore.ts'
import { convertBodyWeight, convertStateUnit, convertWeight } from '@forklift/core/units'
import { recordServer } from './record-server.test-helper.js'

const clone = v => JSON.parse(JSON.stringify(v))
const TODAY = '2026-09-27'
const workout = (id, w) => ({ id, d: '2026-09-20', start: 1, end: 2, entries: [{ id: '0025', sets: [{ w, r: 5, done: true }] }] })
// The profile both devices started from, in kg.
const KG = { ...clone(DEF), unit: 'kg', workouts: [workout('w1', 60)], bodyweight: [{ d: '2026-09-20', w: 80, t: 50 }], exWeights: { '0025': { w: 55, d: '2026-09-20' } } }
let uid = 'u0'
// This device in step with the server, holding `S` (the server's profile unless given).
async function inStep(server, extra = {}) {
  useStore.setState({ S: { ...clone(DEF), ...server.doc(), ...extra }, user: { id: uid }, ready: true })
  await useStore.getState().pullState()
}

beforeEach(() => { uid = 'u-' + Math.random().toString(36).slice(2); localStorage.clear(); api.mockReset() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

describe('converting the unit while another device logs in the old one', () => {
  it('the converting device pushes at once, and every converted number reaches the server', async () => {
    const server = recordServer(api, clone(KG))
    await inStep(server)
    await useStore.getState().setUnit('lb')
    const S = server.doc()
    expect(S.unit).toBe('lb')
    expect(S.bodyweight[0].w).toBe(convertBodyWeight(80, 'kg', 'lb'))
    expect(S.workouts[0].entries[0].sets[0].w).toBe(convertWeight(60, 'kg', 'lb'))
    expect(S.exWeights['0025'].w).toBe(convertWeight(55, 'kg', 'lb'))
  })

  it('the device still in kg converts its own weigh-in when it pulls the switch, and sends it up in lb', async () => {
    const server = recordServer(api, clone(KG))
    await inStep(server)
    // the other device converted; this one logs a weigh-in in kg and pushes before it has pulled
    server.write({ ...convertStateUnit(server.doc(), 'lb'), unitSet: { at: Date.now() - 1000, convert: true } })
    useStore.getState().update(s => { s.bodyweight.push({ d: TODAY, w: 81, t: Date.now() }) })
    await useStore.getState().pushState()
    await useStore.getState().pullState()

    for (const S of [useStore.getState().S, server.doc()]) {
      expect(S.unit).toBe('lb')                                                // the later choice holds
      expect(S.bodyweight.find(b => b.d === TODAY).w).toBe(convertBodyWeight(81, 'kg', 'lb'))
      expect(S.bodyweight.find(b => b.d === '2026-09-20').w).toBe(convertBodyWeight(80, 'kg', 'lb'))
      expect(S.workouts[0].entries[0].sets[0].w).toBe(convertWeight(60, 'kg', 'lb'))
      // never the lb number under a kg label, nor converted twice
      expect(S.exWeights['0025'].w).toBe(convertWeight(55, 'kg', 'lb'))
    }
  })

  it('a running workout on the device still in kg comes over in lb', async () => {
    const server = recordServer(api, clone(KG))
    const active = { id: 'run', d: TODAY, start: 5, entries: [{ id: '0025', sets: [{ w: 100, r: 5 }] }] }
    await inStep(server, { active })
    server.write({ ...convertStateUnit(server.doc(), 'lb'), unitSet: { at: Date.now() - 1000, convert: true } })
    await useStore.getState().pullState()
    expect(useStore.getState().S.active.entries[0].sets[0].w).toBe(convertWeight(100, 'kg', 'lb'))
  })

  it('"Keep the numbers, change the label" relabels the other copy instead of converting it', async () => {
    const server = recordServer(api, clone(KG))
    await inStep(server)
    server.write({ ...server.doc(), unit: 'lb', unitSet: { at: Date.now() - 1000, convert: false } })
    useStore.getState().update(s => { s.bodyweight.push({ d: TODAY, w: 180, t: Date.now() }) })
    await useStore.getState().pullState()
    const S = server.doc()
    expect(S.unit).toBe('lb')
    expect(S.bodyweight.find(b => b.d === TODAY).w).toBe(180)
    expect(S.exWeights['0025'].w).toBe(55)
  })

  // Review of 771184c9: the history was relabelled, but the running session was converted.
  it('a label-only switch elsewhere relabels the running session too', async () => {
    const server = recordServer(api, clone(KG))
    const active = { id: 'run', d: TODAY, start: 5, entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }] }] }
    await inStep(server, { active })
    server.write({ ...server.doc(), unit: 'lb', unitSet: { at: Date.now() - 1000, convert: false } })
    await useStore.getState().pullState()
    expect(useStore.getState().S.unit).toBe('lb')
    expect(useStore.getState().S.active.entries[0].sets[0].w).toBe(100)
  })

  // #322: the converted copy of a record nobody edited here counted as an edit, and beat the
  // correction made on the device that switched.
  it('what was corrected after the switch is not undone by a device that pulls both at once', async () => {
    const server = recordServer(api, clone(KG))
    await inStep(server)
    const switched = convertStateUnit(server.doc(), 'lb')
    const at = Date.now() - 60_000
    server.write({ ...switched, unitSet: { at, convert: true } }, at)
    const fixed = clone(server.doc())
    fixed.workouts[0].entries[0].sets[0].w = 60 // typed in lb all along, under a kg label
    fixed.exWeights['0025'].w = 60
    server.write(fixed, at + 1000)
    await useStore.getState().pullState()
    for (const S of [useStore.getState().S, server.doc()]) {
      expect(S.unit).toBe('lb')
      expect(S.workouts[0].entries[0].sets[0].w).toBe(60)
      expect(S.exWeights['0025'].w).toBe(60)
      expect(S.bodyweight[0].w).toBe(convertBodyWeight(80, 'kg', 'lb'))
    }
    expect(useStore.getState().unsyncedChanges().count).toBe(0)
  })

  it('a workout deleted after the switch stays deleted', async () => {
    const server = recordServer(api, clone(KG))
    await inStep(server)
    const at = Date.now() - 60_000
    server.write({ ...convertStateUnit(server.doc(), 'lb'), unitSet: { at, convert: true } }, at)
    server.write({ ...server.doc(), workouts: [] }, at + 1000)
    await useStore.getState().pullState()
    expect(useStore.getState().S.workouts).toEqual([])
    expect(server.doc().workouts || []).toEqual([])
  })

  it('an edit that loses to the switched record does not convert that record a second time', async () => {
    const server = recordServer(api, clone(KG))
    await inStep(server)
    // Edited here in kg, then switched elsewhere a little later, before this device has pulled.
    useStore.getState().update(s => { s.workouts[0].entries[0].sets[0].r = 4 })
    const at = Date.now() + 5_000
    vi.useFakeTimers({ now: at + 1000, toFake: ['Date'] })
    server.write({ ...convertStateUnit(server.doc(), 'lb'), unitSet: { at, convert: true } }, at)
    await useStore.getState().pushState()
    await useStore.getState().pullState()
    vi.useRealTimers()
    for (const S of [useStore.getState().S, server.doc()]) {
      expect(S.unit).toBe('lb')
      expect(S.workouts[0].entries[0].sets[0].w).toBe(convertWeight(60, 'kg', 'lb'))
    }
  })

  it('a unit switch does not make an edit that lost look like a newer one', async () => {
    const server = recordServer(api, clone(KG))
    await inStep(server)
    // Edited here with no connection, then corrected and switched elsewhere; something else is edited here last.
    useStore.getState().update(s => { s.workouts[0].entries[0].sets[0].r = 4 })
    const real = api.getMockImplementation()
    api.mockImplementation(async () => { throw Object.assign(new Error('offline'), { status: undefined }) })
    await useStore.getState().pushState()
    api.mockImplementation(real)
    const at = Date.now() + 5_000
    vi.useFakeTimers({ now: at + 1000, toFake: ['Date'] })
    const theirs = convertStateUnit(server.doc(), 'lb')
    theirs.workouts[0].entries[0].sets[0].r = 6
    server.write({ ...theirs, unitSet: { at, convert: true } }, at)
    useStore.getState().update(s => { s.restSec = 75 })
    await useStore.getState().pushState()
    vi.useRealTimers()
    for (const S of [useStore.getState().S, server.doc()]) {
      expect(S.unit).toBe('lb')
      expect(S.restSec).toBe(75)
      expect(S.workouts[0].entries[0].sets[0].r).toBe(6)
    }
  })
})
