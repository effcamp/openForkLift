// @vitest-environment happy-dom

/* A workout kept aside by a sign-out comes back on the next sign-in in the unit of the profile it
   joins: switched to lb (converting) on another device meanwhile, its 100 kg sets came back as
   100 lb, and finishing it logged the wrong weights. (QA 2026-10-06.) */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { DEF } from './profile/defaults.ts'
import { convertStateUnit } from '@forklift/core/units'
import { recordServer } from './record-server.test-helper.js'
import { putSave, reopen, saved, useStore } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const active = { id: 'run1', d: '2026-10-06', start: 1, name: 'Push', entries: [{ id: '0025', sets: [{ w: 100, r: 5, done: true }, { w: 100, r: 5, done: false }] }] }
beforeEach(async () => { localStorage.clear(); await reopen(); api.mockReset() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

describe('a kept running workout and a unit switch elsewhere', () => {
  it('comes back converted into the profile\'s unit', async () => {
    const S = { ...clone(DEF), _ts: 100, unit: 'kg', workouts: [], active: clone(active) }
    const server = recordServer(api, { ...clone(DEF), unit: 'kg', workouts: [] })
    server.markInStep('u1')
    await reopen()
    useStore.setState({ S, user: { id: 'u1', name: 'x' }, ready: true })
    expect(await useStore.getState().signOut()).toEqual({ owed: false })
    // meanwhile, another device switches the profile to lb, converting
    server.write({ ...convertStateUnit(server.doc(), 'lb'), unitSet: { at: 400, convert: true } })
    useStore.getState().setUser({ id: 'u1', name: 'x' }, { adopt: true })
    await useStore.getState().adoptProfile(async () => true)
    const after = useStore.getState().S
    expect(after.unit).toBe('lb')
    expect(after.active.entries[0].sets[0].w).toBeCloseTo(220.5, 0)
  })
})
