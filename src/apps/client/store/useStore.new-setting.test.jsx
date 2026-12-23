// @vitest-environment happy-dom

/* A setting an update adds starts at its default on this device. That default is no choice: what
   another device chose for it meanwhile stays, here and on the server. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api) }
})
vi.mock('./useUI.ts', () => ({ useUI: { getState: () => ({ toast: vi.fn() }) } }))

import { api } from '../lib/api.ts'
import { recordServer } from './record-server.test-helper.js'
import { DEF } from './profile/defaults.ts'
import { reopen, useStore } from '../test/utils/saved.ts'

const clone = value => JSON.parse(JSON.stringify(value))
const { showWater: _new, ...before } = clone(DEF)
const signedIn = S => useStore.setState({ S, user: { id: 'user-1' }, ready: true, config: { records: true } })

beforeEach(async () => {
  localStorage.clear(); await reopen()
  api.mockReset()
})
afterEach(() => {
  localStorage.clear()
  useStore.setState({ S: clone(DEF), user: null, ready: false, config: null })
})

// A server in step with this device before the update, which then loads with the default filled in.
const updated = async () => {
  const server = recordServer(api, before)
  server.markInStep('user-1')
  await reopen()
  signedIn(clone(DEF))
  return server
}

describe('a setting that came with an update', () => {
  it('takes what another device chose, instead of putting the default over it', async () => {
    const server = await updated()
    server.write({ ...before, showWater: false }, Date.now() - 60_000)
    await useStore.getState().pullState()
    expect(useStore.getState().S.showWater).toBe(false)
    expect(server.doc().showWater).toBe(false)
    expect(useStore.getState().unsyncedChanges().count).toBe(0)
  })

  it('keeps that choice when an edit made offline is sent before anything is pulled', async () => {
    const server = await updated()
    server.write({ ...before, showWater: false }, Date.now() - 60_000)
    useStore.getState().update(S => {
      S.restSec = 75
    })
    await useStore.getState().pushState()
    expect(useStore.getState().S.showWater).toBe(false)
    expect(server.doc()).toMatchObject({ showWater: false, restSec: 75 })
  })

  it('is settled once when the server only has a deletion of it, and can still be switched off', async () => {
    const server = await updated()
    server.write({ ...before, showWater: false }, Date.now() - 60_000)
    server.write(before, Date.now() - 30_000)
    await useStore.getState().pullState()
    expect(useStore.getState().S.showWater).toBe(true)
    expect(useStore.getState().unsyncedChanges().count).toBe(0)
    expect(server.sent().length).toBeLessThan(3)

    useStore.getState().update(S => {
      S.showWater = false
    })
    await useStore.getState().pushState()
    expect(server.doc().showWater).toBe(false)
  })

  it('switched off here stays off through a restart and a sync', async () => {
    const server = await updated()
    await useStore.getState().pullState()
    expect(server.doc().showWater).toBeUndefined() // nobody chose it: that is not sent
    useStore.getState().update(S => {
      S.showWater = false
    })
    await useStore.getState().pushState()
    expect(server.doc().showWater).toBe(false)

    vi.resetModules()
    const again = (await import('./useStore.ts')).useStore
    expect(again.getState().S.showWater).toBe(false)
    again.setState({ user: { id: 'user-1' }, ready: true, config: { records: true } })
    await again.getState().pullState()
    expect(again.getState().S.showWater).toBe(false)
    expect(server.doc().showWater).toBe(false)
  })
})
