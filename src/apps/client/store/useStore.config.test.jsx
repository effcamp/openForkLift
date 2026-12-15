// @vitest-environment happy-dom
// /api/config is what tells a client what the server offers (guest mode, API tokens, MCP…).
// loadConfig() caches it for a boot; refreshConfig() always asks — the pairing screen on a phone
// relies on that, because the admin may have switched something on since boot.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api.ts', async () => {
  const api = vi.fn()
  return { api, trpcFetch: (await import('../test/utils/trpc.ts')).trpcOverRest(api) }
})

import { api } from '../lib/api.ts'
import { useStore } from './useStore.ts'

beforeEach(() => { api.mockReset(); useStore.setState({ config: null }) })
afterEach(() => { useStore.setState({ config: null }) })

describe('server config', () => {
  it('loadConfig fetches once and then answers from the cache', async () => {
    api.mockResolvedValue({ invite_only: true, allow_guest: false, api_tokens: true })
    expect(await useStore.getState().loadConfig()).toEqual({ invite_only: true, allow_guest: false, api_tokens: true })
    expect(await useStore.getState().loadConfig()).toMatchObject({ api_tokens: true })
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith('/api/config')
  })

  it('refreshConfig always asks the server, so a feature switched on after boot is seen', async () => {
    api.mockResolvedValueOnce({ invite_only: true, allow_guest: false })
    await useStore.getState().loadConfig()
    expect(useStore.getState().config.mcp).toBeUndefined()

    api.mockResolvedValueOnce({ invite_only: true, allow_guest: false, api_tokens: true, mcp: true })
    await useStore.getState().refreshConfig()
    expect(useStore.getState().config.mcp).toBe(true)
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('a sign-in re-asks only when the held copy was fetched without a session', async () => {
    // GET /api/config says in `signed_in` whether it saw a session, and adds its session-only
    // keys only then (src/services/api/server.ts). A copy without it came back unauthenticated.
    localStorage.clear()
    api.mockResolvedValueOnce({ invite_only: false, allow_guest: true, signed_in: false })
    await useStore.getState().loadConfig()
    expect(useStore.getState().config.api_tokens).toBeUndefined()

    api.mockResolvedValueOnce({ invite_only: false, allow_guest: true, signed_in: true, api_tokens: true })
    useStore.getState().setUser({ id: 'u1', name: 'A' })
    await vi.waitFor(() => expect(useStore.getState().config.api_tokens).toBe(true))
    expect(api).toHaveBeenCalledTimes(2)

    // A copy made for a session is already the right answer.
    useStore.getState().setUser({ id: 'u1', name: 'A' })
    expect(api).toHaveBeenCalledTimes(2)
    useStore.setState({ user: null })
    localStorage.clear()
  })

  it('two callers asking at once make one request', async () => {
    // Signing in re-asks and the pairing flow awaits a refresh of its own right after it, so
    // both used to go out. It is one answer.
    api.mockResolvedValue({ invite_only: false, allow_guest: true, signed_in: true })
    const [a, b] = await Promise.all([useStore.getState().refreshConfig(), useStore.getState().refreshConfig()])
    expect(api).toHaveBeenCalledTimes(1)
    expect(a).toEqual(b)

    // Not a cache, though: the next caller gets a fresh answer, which is the whole point of
    // refreshConfig.
    await useStore.getState().refreshConfig()
    expect(api).toHaveBeenCalledTimes(2)
  })

  it('an unreachable server leaves the cached config alone', async () => {
    useStore.setState({ config: { api_tokens: true } })
    api.mockRejectedValueOnce(new Error('offline'))
    expect(await useStore.getState().refreshConfig()).toBeNull()
    expect(useStore.getState().config.api_tokens).toBe(true)
  })
})
