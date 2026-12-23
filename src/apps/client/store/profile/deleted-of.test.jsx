// @vitest-environment happy-dom
// What Health Connect is told was deleted (records.ts deletedOf, saving.ts noteGone): what it holds of a workout goes with it,
// and what is only missing here stays.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('../useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))
const told = vi.hoisted(() => ({ get: null }))
vi.mock('../../lib/health-sync.ts', async real => ({ ...(await real()), initHealthSync: (_get, _apply, deleted) => { told.get = deleted } }))

import { api } from '../../lib/api.ts'
import { deletedIn } from '../../lib/health-connect.ts'
import { DEF } from './defaults.ts'
import { recordServer } from '../record-server.test-helper.js'
import { reopen, useStore } from '../../test/utils/saved.ts'

const clone = v => JSON.parse(JSON.stringify(v))
const PROFILE = {
  ...clone(DEF),
  workouts: ['w1', 'w2'].map((id, i) => ({ id, d: '2026-09-2' + i, start: 1, end: 2, entries: [] })),
  bodyweight: [{ d: '2026-09-01', w: 80, t: 10 }, { d: '2026-09-02', w: 81, t: 11 }],
}
const deleted = () => deletedIn(useStore.getState().S, told.get?.())
const names = () => { const d = deleted(); return [...Object.keys(d.workouts), ...Object.keys(d.weighIns), ...Object.keys(d.bodyweight)] }

beforeEach(async () => { localStorage.clear(); api.mockReset(); await reopen() })
afterEach(() => { localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

it('of an account: what was deleted here, on another device and by a reset, also once its session has ended', async () => {
  const srv = recordServer(api, PROFILE)
  srv.markInStep('u1')
  await reopen()
  useStore.setState({ user: { id: 'u1' }, ready: true })
  expect(names()).toEqual([])
  useStore.getState().update(s => { s.workouts.shift() })
  expect(names()).toEqual(['w1'])
  srv.write({ ...srv.doc(), workouts: srv.doc().workouts, bodyweight: PROFILE.bodyweight.slice(1) }, Date.now())
  await useStore.getState().pushState()
  expect(names()).toEqual(['w1', '2026-09-01.0'])
  useStore.getState().resetEverything()
  expect(names().sort()).toEqual(['2026-09-01.0', '2026-09-02.0', 'w1', 'w2'])
})

it('of a guest, who has no lists: what was deleted', async () => {
  useStore.setState({ S: clone(PROFILE), user: null, ready: true })
  useStore.getState().update(s => { s.workouts.shift(); s.bodyweight.shift() })
  expect(names()).toEqual(['w1', '2026-09-01'])
})
