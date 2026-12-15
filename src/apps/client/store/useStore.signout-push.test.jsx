// @vitest-environment happy-dom

/* Signing out left this browser's push subscription filed under the account, so a shared or lost
   device kept getting its reminders and rest alerts. A sign-out now turns push off here first,
   while the session can still tell the server which row to drop. "Sign out everywhere" turns it
   off here once the server has ended the sessions (and dropped every row itself), so a request
   that fails leaves push as it was. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls = []
vi.mock('../lib/api.ts', async () => {
  const api = vi.fn(async path => { calls.push(path); return { ok: true } })
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api), setRemoteAuth: vi.fn() }
})
vi.mock('../lib/push.ts', async orig => ({ ...(await orig()), pushSupported: () => true, disablePush: vi.fn(async () => { calls.push('disablePush') }) }))
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn(), stopRest: vi.fn(), abandonWork: vi.fn() }) } }))
vi.mock('../sheets.tsx', () => ({ askAddDeviceData: async () => true }))

import { DEF, useStore } from './useStore.ts'
import { api } from '../lib/api.ts'
import { disablePush } from '../lib/push.ts'
import { recordServer } from './record-server.test-helper.js'

const clone = v => JSON.parse(JSON.stringify(v))
beforeEach(() => {
  calls.length = 0
  recordServer(api, null, { fallback: async path => { calls.push(path); return { ok: true } } })
  vi.stubGlobal('Notification', { permission: 'granted' })
  localStorage.clear()
  useStore.setState({ S: { ...clone(DEF), _ts: 1 }, user: null, ready: true })
  useStore.getState().setUser({ id: 'u1', name: 'Olga' })
})
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); localStorage.clear(); useStore.setState({ S: clone(DEF), user: null, ready: false }) })

describe('signing out turns push off in this browser', () => {
  it('sign out: push goes off before the logout request', async () => {
    await useStore.getState().signOut({ force: true })
    expect(calls.filter(c => c === 'disablePush' || c === '/api/logout')).toEqual(['disablePush', '/api/logout'])
  })

  it('sign out everywhere: push goes off after the server ended the sessions', async () => {
    await useStore.getState().signOutAll({ force: true })
    expect(calls.filter(c => c === 'disablePush' || c === '/api/logout/all')).toEqual(['/api/logout/all', 'disablePush'])
  })

  it('sign out everywhere that fails leaves push on', async () => {
    recordServer(api, null, { fallback: async path => { calls.push(path); if (path === '/api/logout/all') throw new Error('offline'); return { ok: true } } })
    await expect(useStore.getState().signOutAll({ force: true })).rejects.toThrow('offline')
    expect(disablePush).not.toHaveBeenCalled()
  })

  it('a browser that never allowed notifications is not asked', async () => {
    vi.stubGlobal('Notification', { permission: 'default' })
    await useStore.getState().signOut({ force: true })
    expect(disablePush).not.toHaveBeenCalled()
  })

  it('a push that cannot be turned off does not stop the sign-out', async () => {
    disablePush.mockRejectedValueOnce(new Error('Service worker not ready'))
    expect(await useStore.getState().signOut({ force: true })).toEqual({ owed: false })
    expect(calls).toContain('/api/logout')
  })
})
