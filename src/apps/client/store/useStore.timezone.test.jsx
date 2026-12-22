// @vitest-environment happy-dom

/* The phone's timezone on the profile (S.tz, #92): the server's reminders and the MCP work out
   "today" and a reminder's time in it, so the store stamps it on every load, and again when the
   app comes back after a trip moved the phone's zone. The zone is the process's (TZ), which
   Node reads again when it is set. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
const wait = (ms = 20) => new Promise(r => setTimeout(r, ms))
let TZ, srv

const serving = async S => {
  api.mockReset()
  srv = recordServer(api, S, {
    fallback: async path => {
      if (path === '/api/config') return { allow_guest: false, signed_in: true, coach: null }
      if (path === '/api/me') return { user: USER }
      return { ok: true }
    },
  })
  srv.markInStep(USER.id)
  await reopen()
  return srv
}

beforeEach(async () => {
  TZ = process.env.TZ
  localStorage.clear()
  await reopen({ owner: USER.id })
  useStore.setState({ S: clone(DEF), user: null, ready: false, sync: { ...fresh }, config: null })
})
afterEach(() => {
  if (TZ === undefined) delete process.env.TZ
  else process.env.TZ = TZ
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false, sync: { ...fresh }, config: null })
})

describe('the phone\'s timezone on the profile', () => {
  it('is stamped on load, reminder on or off', async () => {
    process.env.TZ = 'America/Halifax'
    await serving({ ...clone(DEF) })
    useStore.setState({ S: { ...clone(DEF), ...srv.doc() }, user: USER, ready: false })
    await useStore.getState().boot()
    expect(useStore.getState().S.tz).toBe('America/Halifax')
    expect(useStore.getState().S.reminder.tz).toBe(null)   // off: its own zone is left alone
  })

  it('follows the phone when the app comes back in another zone, with the reminders that are on', async () => {
    const S = { ...clone(DEF), tz: 'America/Halifax', reminder: { ...DEF.reminder, on: true, tz: 'America/Halifax' } }
    await serving(S)
    useStore.setState({ S: { ...clone(DEF), ...srv.doc() }, user: USER, ready: true, sync: { ...fresh } })
    process.env.TZ = 'Europe/Lisbon'
    window.dispatchEvent(new Event('online'))   // one of the ways back in (checkRev)
    await wait()
    expect(useStore.getState().S.tz).toBe('Europe/Lisbon')
    expect(useStore.getState().S.reminder.tz).toBe('Europe/Lisbon')
  })

  it('changes nothing while the zone stays the same', async () => {
    process.env.TZ = 'America/Halifax'
    const S = { ...clone(DEF), tz: 'America/Halifax' }
    await serving(S)
    useStore.setState({ S: { ...clone(DEF), ...srv.doc() }, user: USER, ready: true, sync: { ...fresh } })
    const before = useStore.getState().S
    window.dispatchEvent(new Event('online'))
    await wait()
    expect(useStore.getState().S.edited?.tz).toBeUndefined()
    expect(useStore.getState().S.tz).toBe(before.tz)
  })
})
