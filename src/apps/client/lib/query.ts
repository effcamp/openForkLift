// TanStack Query for what the server answers: the one QueryClient, and `trpc`, which makes the
// options its hooks take from a procedure:
//
//   const tokens = useQuery(trpc.tokens.list.queryOptions())
//   const revoke = useMutation(trpc.tokens.revoke.mutationOptions())
//   queryClient.setQueryData(trpc.tokens.list.queryKey(), d)
//
// The training log is not kept here: it lives on the device (store/useStore.ts) and syncs as
// records. Query keys that start with 'gym' mirror that store; they follow it, not the server, so
// nothing below drops or asks for them again.
import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import type { Query } from '@tanstack/react-query'
import { createTRPCOptionsProxy } from '@trpc/tanstack-react-query'
import type { StoreApi } from 'zustand'
import type { ApiError } from './api.ts'
import { trpcClient } from './trpc.ts'
import type { StoreState } from '../store/useStore.ts'

const apiError = (e: unknown): Partial<ApiError> => e ?? {}

/** Whether the server gave no answer of its own: nothing answered, or it is down (5xx). A refusal
 * is an answer, and asking again would only get the same one. */
export const notReached = (e: unknown): boolean => {
  const { status } = apiError(e)
  return status == null || status >= 500
}
/** The session ended: 401 from ForkLift itself, not from Cloudflare Access in front of it. */
const signedOut = (e: unknown): boolean => apiError(e).status === 401 && apiError(e).code !== 'cf-access'
const ofServer = (q: Pick<Query, 'queryKey'>): boolean => q.queryKey[0] !== 'gym'

let onSignedOut: () => void = () => {}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (e, q) => {
      if (ofServer(q) && signedOut(e)) onSignedOut()
    }
  }),
  mutationCache: new MutationCache({
    onError: e => {
      if (signedOut(e)) onSignedOut()
    }
  }),
  defaultOptions: {
    queries: {
      // Shown at once from the cache, and asked again when a screen opens or the app comes back,
      // unless it was asked a moment ago (two parts of one screen, a quick there and back).
      staleTime: 5000,
      // Once more, after a second, when the request got no answer at all. Not after a timeout:
      // that has already kept the screen waiting (lib/api.ts TIMEOUT_GET_MS).
      retry: (n, e) => n < 1 && apiError(e).status == null && apiError(e).code !== 'timeout',
      retryDelay: 1000,
      // Always asked, whatever navigator.onLine says: it is wrong often enough in a WebView and on
      // a home network without internet, and a paused query would show "Loading" for ever.
      networkMode: 'always',
      refetchOnReconnect: true
    },
    mutations: { networkMode: 'always', retry: false }
  }
})

export const trpc = createTRPCOptionsProxy({ client: trpcClient, queryClient })

/** What decides which days are training days (core/training-days.ts). */
const trainingIn = ({ S }: StoreState): unknown[] => [
  S?.workouts,
  S?.dayPlan,
  S?.week,
  S?.queue,
  S?.rotation,
  S?.weekTarget
]

/**
 * Keeps the cache with the account and the server (started once, by start.tsx):
 * - another account, or none: what the last one was shown goes, and a signed-in one's is asked for;
 * - the store heard from the server: what is on screen and could not be reached is asked again;
 * - the server has a workout or a plan it did not have: food's targets are asked again, which go by them (#611);
 * - a call hears that the session ended: the store asks the server itself, and says so.
 */
export function startQuerySync(store: Pick<StoreApi<StoreState>, 'getState' | 'subscribe'>): () => void {
  onSignedOut = () => {
    if (store.getState().user) void store.getState().pullState()
  }
  let told = trainingIn(store.getState())
  const stop = store.subscribe((s, was) => {
    if (s.user?.id !== was.user?.id) {
      // One on screen is reset, not removed: removed, its screen would go on showing what it had.
      for (const q of queryClient.getQueryCache().findAll({ predicate: ofServer }))
        if (q.getObserversCount()) q.reset()
        else queryClient.getQueryCache().remove(q)
      if (s.user) void queryClient.refetchQueries({ type: 'active', predicate: ofServer })
    }
    if (s.sync.lastSynced !== was.sync.lastSynced) {
      const now = trainingIn(s)
      if (now.some((v, i) => v !== told[i])) void queryClient.invalidateQueries(trpc.food.targets.pathFilter())
      told = now
    }
    // `lastSynced` moves only once both sides agree; an answer alone clears the error.
    const heard =
      s.sync.lastSynced !== was.sync.lastSynced || (!!was.sync.lastError && !s.sync.lastError && !s.sync.offline)
    if (heard)
      void queryClient.refetchQueries({
        type: 'active',
        predicate: q => ofServer(q) && q.state.status === 'error' && notReached(q.state.error)
      })
  })
  return () => {
    stop()
    onSignedOut = () => {}
  }
}
