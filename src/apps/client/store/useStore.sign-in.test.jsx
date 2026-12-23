// @vitest-environment happy-dom

/* Signing in on a device that was used without the account (#502, step 7a). */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'
import { reopen, useStore } from '../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const bench = w => [{ id: '0025', sets: [{ w, r: 5, done: true }] }]
const workout = (id, w, d) => ({ id, d, start: 1, end: 2, entries: bench(w) })
const ME = { id: 'u1', name: 'x' }

beforeEach(async () => { localStorage.clear(); await reopen(); api.mockReset() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

// #470, case 2.
it('"Add them" converts the numbers of this device also where the account once switched only its label', async () => {
  const server = recordServer(api, { ...clone(DEF), unit: 'kg', workouts: [workout('w1', 80, '2026-10-01')] })
  server.switchUnit('lb', false)
  useStore.setState({ ready: true })
  useStore.getState().update(S => { S.workouts = [workout('g1', 100, '2026-10-05')]; S.active = { id: 'run', d: '2026-10-06', start: 1, entries: bench(60) } })
  useStore.getState().setUser(ME, { adopt: true })
  await useStore.getState().adoptProfile(async () => true)
  const { S } = useStore.getState()
  expect([S.unit, ...S.workouts.map(w => w.entries[0].sets[0].w), S.active.entries[0].sets[0].w]).toEqual(['lb', 80, 220.5, 132.5])
  expect(server.doc().workouts.map(w => w.entries[0].sets[0].w)).toEqual([80, 220.5])
})
