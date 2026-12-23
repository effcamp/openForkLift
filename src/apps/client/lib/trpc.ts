// The app's tRPC client (src/services/api/trpc/router.ts), typed by the server's own router. Screens use it
// through TanStack Query (lib/query.ts); the store and other code outside React call it directly:
// `trpcClient.auth.me.query()`.
//
// It sends everything through lib/api.ts (trpcFetch), so a call has the paired phone's address and
// token, the Cloudflare Access headers, the time limits and the native retry that api() has, and
// fails the same way: `status` (undefined when nothing answered) and `code` are on the error, as on
// api()'s. Its `data` is tRPC's own ({ httpStatus, appCode, extra, issues }).
//
// Imports neither store, so both stores can import it.
import { createTRPCClient, httpBatchLink, httpLink, routerType, splitLink, TRPCClientError } from '@trpc/client'
import type { TRPCLink } from '@trpc/client'
import { observable } from '@trpc/server/observable'
import { CONTRACT } from '@forklift/contract/breaking'
import type { AppRouter, AppRouterInputs, AppRouterOutputs } from '../../../services/api/trpc/router.ts'
import { trpcFetch, type ApiError } from './api.ts'
import { foodMessage } from './food-error.ts'

export type { AppRouter, AppRouterInputs, AppRouterOutputs }

/** What a call may say about how it is sent: `trpcClient.sync.exchange.mutate(input, { context: { alone: true } })`. */
export interface CallContext {
  /** In a request of its own, never batched: another call's failure or size can't take it down. */
  alone?: boolean
  /** Time limit in ms, 0 for none (only with `alone`; lib/api.ts has the defaults). */
  timeout?: number
  /** Gzip the body: the sync push, to a server whose config says `gzip_body` (only with `alone`). */
  gzip?: boolean
}

// lib/api.ts puts the server's address in front.
const URL_PATH = '/api/trpc'
// The server takes 20 calls a batch (src/services/api/trpc/handler.ts MAX_BATCH); the address stays well under
// what proxies allow.
const MAX_BATCH = 20
const MAX_URL = 2000

/** Which contract this app speaks, on every call: the server refuses to sync with another one
 * (src/services/api/trpc/init.ts, docs/API_CONTRACT.md). */
const withContract = (url: string | URL | Request): string => {
  const u = url as string // the links only ever pass text
  return `${u}${u.includes('?') ? '&' : '?'}contract=${CONTRACT}`
}

/** The fields api()'s errors have, put on tRPC's: what the store and the screens switch on. */
export function withApiFields<E extends Error>(e: E): E & ApiError {
  const { data, cause } = e as { data?: AnswerData | null; cause?: ApiError }
  const extra = data?.extra
  return Object.assign(e, {
    status: data ? data.httpStatus : cause?.status,
    code: data ? codeOf(data) : cause?.code,
    ...(typeof extra?.retryAfter === 'number' ? { retryAfter: extra.retryAfter } : {})
  }) as E & ApiError
}
/** The server's code. For another contract, which side is behind: 'app-old' or 'server-old'. */
const codeOf = ({ appCode, extra }: AnswerData): string | undefined =>
  appCode === 'contract' ? (Number(extra?.contract) > CONTRACT ? 'app-old' : 'server-old') : (appCode ?? undefined)
/** A refusal's `data` (src/services/api/trpc/init.ts errorFormatter), the part read here. */
interface AnswerData {
  httpStatus?: number
  appCode?: string | null
  extra?: Record<string, unknown> | null
}

const apiErrors: TRPCLink<AppRouter, { context: object }> =
  () =>
  ({ op, next }) =>
    observable(observer =>
      next(op).subscribe({
        next: v => observer.next(v),
        error: e => {
          const err = withApiFields(TRPCClientError.from(e))
          if (op.path.startsWith('food.')) err.message = foodMessage(err)
          observer.error(err)
        },
        complete: () => observer.complete()
      })
    )

// One request for one call, made per call so its context reaches trpcFetch.
const aloneLink: TRPCLink<AppRouter, { context: CallContext }> =
  runtime =>
  ({ op, next }) => {
    const { timeout, gzip } = op.context as CallContext
    return httpLink<AppRouter>({
      url: URL_PATH,
      fetch: (url, init) => trpcFetch(withContract(url), init, { timeout, gzip })
    })(runtime)({ op, next })
  }

export const trpcClient = createTRPCClient({
  router: routerType<AppRouter>(),
  links: [
    apiErrors,
    splitLink({
      context: { alone: false },
      condition: op => op.context.alone,
      true: aloneLink,
      false: httpBatchLink({
        url: URL_PATH,
        maxItems: MAX_BATCH,
        maxURLLength: MAX_URL,
        fetch: (url, init) => trpcFetch(withContract(url), init)
      })
    })
  ]
})
