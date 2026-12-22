// @vitest-environment happy-dom

/* Edits stamped on the server's clock (#92). A sync conflict goes to the later edit, so a phone
   whose clock runs an hour ahead would win every one: the store corrects its clock by the `now`
   of each sync answer and stamps its changes with the corrected time. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { DEF } from './profile/defaults.ts'
import { recordServer } from './record-server.test-helper.js'
import { reopen, saved, useStore } from '../test/utils/saved.ts'

const clone = value => JSON.parse(JSON.stringify(value))
const USER = { id: 'user-1', name: 'One' }
const fresh = { offline: false, pending: false, auth: false, lastError: null, lastSynced: 0, server: null }
const HOUR = 3_600_000

beforeEach(async () => {
  localStorage.clear()
  await reopen({ owner: USER.id })
  useStore.setState({ S: clone(DEF), user: null, ready: false, sync: { ...fresh }, config: null })
})
afterEach(() => {
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false, sync: { ...fresh }, config: null })
})

it('a phone an hour ahead stamps its edits on the server\'s clock', async () => {
  api.mockReset()
  const srv = recordServer(api, { ...clone(DEF) }, { fallback: async () => ({ ok: true }) })
  srv.markInStep(USER.id)
  await reopen()
  // the server's clock is an hour behind this device's: every sync answer says so
  const serve = api.getMockImplementation()
  api.mockImplementation(async (path, opts) => {
    const res = await serve(path, opts)
    return String(path).startsWith('/api/gym/sync') && res && typeof res === 'object' ? { ...res, now: Date.now() - HOUR } : res
  })
  useStore.setState({ S: { ...clone(DEF), ...srv.doc() }, user: USER, ready: true, sync: { ...fresh } })
  await useStore.getState().syncNow()                       // a pull measures the clock
  expect(saved().skew).toBeLessThan(-HOUR + 1_000)

  useStore.getState().update(s => { s.restSec = 75 })
  await useStore.getState().pushState()
  const sent = srv.sent().find(c => c.id === 'restSec')
  expect(sent).toBeTruthy()
  expect(Math.abs(sent.at - (Date.now() - HOUR))).toBeLessThan(5_000)
})
