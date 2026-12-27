// The query defaults, and what startQuerySync does to the cache when the account or the server's
// state changes (lib/query.ts).
import { QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { notReached, queryClient, startQuerySync, trpc } from './query.ts'
import type { StoreState } from '../store/useStore.ts'

const fail = (status?: number, code?: string) => Object.assign(new Error('x'), { status, code })
const pullState = vi.fn<() => Promise<void>>(async () => {})
const makeStore = () =>
  createStore(() => ({ user: { id: 'u1', name: 'A' }, sync: { lastSynced: 1 }, pullState }) as unknown as StoreState)
let stop = () => {}
const observers: (() => void)[] = []
/** A query on screen. */
const watch = (queryKey: unknown[], queryFn: () => Promise<unknown>) => {
  const o = new QueryObserver(queryClient, { queryKey, queryFn, retry: false })
  observers.push(o.subscribe(() => {}))
  return o
}
afterEach(() => {
  stop()
  observers.splice(0).forEach(f => f())
  queryClient.clear()
  pullState.mockClear()
  vi.useRealTimers()
})

describe('notReached', () => {
  it('is no answer or a 5xx, not a refusal', () => {
    expect([fail(), fail(undefined, 'timeout'), fail(502)].map(notReached)).toEqual([true, true, true])
    expect([fail(401), fail(403, 'cf-access'), fail(0, 'not-paired')].map(notReached)).toEqual([false, false, false])
  })
})

describe('retries', () => {
  const tries = async (e: Error) => {
    vi.useFakeTimers()
    const queryFn = vi.fn<() => Promise<unknown>>(() => Promise.reject(e))
    const o = new QueryObserver(queryClient, { queryKey: ['retries', e], queryFn })
    observers.push(o.subscribe(() => {}))
    await vi.advanceTimersByTimeAsync(5000)
    return queryFn.mock.calls.length
  }
  it('asks once more when nothing answered, never after a refusal or a timeout', async () => {
    expect(await tries(fail())).toBe(2)
    expect(await tries(fail(403))).toBe(1)
    expect(await tries(fail(undefined, 'timeout'))).toBe(1)
  })
})

describe('startQuerySync', () => {
  it('drops the server’s answers when the account changes, and keeps what mirrors the device', () => {
    const store = makeStore()
    stop = startQuerySync(store)
    queryClient.setQueryData([['tokens', 'list']], 1)
    queryClient.setQueryData(['gym', 'workouts'], 2)
    store.setState({ user: { id: 'u1', name: 'B' } })
    expect(queryClient.getQueryData([['tokens', 'list']])).toBe(1)
    store.setState({ user: null })
    expect(queryClient.getQueryData([['tokens', 'list']])).toBeUndefined()
    expect(queryClient.getQueryData(['gym', 'workouts'])).toBe(2)
  })

  it('a screen that stays open through a change of account asks for the new one’s', async () => {
    const store = makeStore()
    stop = startQuerySync(store)
    let who = 'A'
    const o = watch([['tokens', 'list']], () => Promise.resolve(who))
    await vi.waitFor(() => expect(o.getCurrentResult().data).toBe('A'))
    who = 'B'
    store.setState({ user: { id: 'u2', name: 'B' } })
    expect(o.getCurrentResult().data).toBeUndefined()
    await vi.waitFor(() => expect(o.getCurrentResult().data).toBe('B'))
  })

  it('asks for food’s targets again once the server has another workout or plan, and only then', async () => {
    const store = makeStore()
    stop = startQuerySync(store)
    const ask = vi.fn<() => Promise<unknown>>(() => Promise.resolve(1))
    watch(trpc.food.targets.get.queryKey({ date: '2026-10-10' }), ask)
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1))
    store.setState({ sync: { lastSynced: 2 } } as unknown as StoreState)
    // Logged on the device, and not on the server yet.
    store.setState({ S: { workouts: [] } } as unknown as StoreState)
    await Promise.resolve()
    expect(ask).toHaveBeenCalledTimes(1)
    store.setState({ sync: { lastSynced: 3 } } as unknown as StoreState)
    await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(2))
    store.setState({ sync: { lastSynced: 4 } } as unknown as StoreState)
    await Promise.resolve()
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('asks again for what could not be reached once the store hears from the server, not for a refusal', async () => {
    const store = makeStore()
    stop = startQuerySync(store)
    const down = vi.fn<() => Promise<unknown>>(() => Promise.reject(fail()))
    const no = vi.fn<() => Promise<unknown>>(() => Promise.reject(fail(403)))
    watch(['down'], down)
    watch(['no'], no)
    await vi.waitFor(() => expect(queryClient.getQueryState(['down'])?.status).toBe('error'))
    store.setState(s => ({ sync: { ...s.sync, lastSynced: 2 } }))
    await vi.waitFor(() => expect(down).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(queryClient.getQueryState(['down'])?.status).toBe('error'))
    // Back, but with changes the server refused: lastSynced stays, the error is gone.
    store.setState(s => ({ sync: { ...s.sync, offline: true, lastError: { status: 0, code: 'network' } } }))
    store.setState(s => ({ sync: { ...s.sync, offline: false, lastError: null } }))
    await vi.waitFor(() => expect(down).toHaveBeenCalledTimes(3))
    expect(no).toHaveBeenCalledTimes(1)
  })

  it('has the store ask the server itself when a query hears the session ended', async () => {
    stop = startQuerySync(makeStore())
    watch(['cf'], () => Promise.reject(fail(401, 'cf-access')))
    await vi.waitFor(() => expect(queryClient.getQueryState(['cf'])?.status).toBe('error'))
    expect(pullState).not.toHaveBeenCalled()
    watch(['ended'], () => Promise.reject(fail(401)))
    await vi.waitFor(() => expect(pullState).toHaveBeenCalledTimes(1))
    const revoke = queryClient.getMutationCache().build(queryClient, { mutationFn: () => Promise.reject(fail(401)) })
    await revoke.execute(undefined).catch(() => {})
    expect(pullState).toHaveBeenCalledTimes(2)
  })
})
