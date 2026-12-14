/* /api/trpc/* (server.ts trpcRoute): hands a request to tRPC's node adapter. server.ts has already
   checked the origin of a POST and read its body (with readBody's cap, JSON-only and gzip rules)
   into `req.body`, which the adapter takes as it is. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { nodeHTTPRequestHandler } from '@trpc/server/adapters/node-http'
import { HttpError } from '../http-error.ts'
import type { Ops } from '../server.ts'
import type { Session } from './init.ts'
import { appRouter } from './router.ts'

/** The most procedures one batched request may call. */
const MAX_BATCH = 20

export function handleTrpc(o: {
  req: IncomingMessage
  res: ServerResponse
  ops: Ops
  session: () => Session | null
  path: string
}): Promise<void> {
  // As every REST answer has them (json() in server.ts).
  o.res.setHeader('Cache-Control', 'no-store')
  o.res.setHeader('X-Content-Type-Options', 'nosniff')
  return nodeHTTPRequestHandler({
    req: o.req,
    res: o.res,
    path: o.path,
    router: appRouter,
    maxBatchSize: MAX_BATCH,
    createContext: () => ({ req: o.req, res: o.res, ops: o.ops, session: o.session }),
    // A refusal (an HttpError) is the caller's to act on, never logged; anything else is a real
    // 500, logged as the REST catch-all logs one.
    onError({ error, path }) {
      if (error.code !== 'INTERNAL_SERVER_ERROR' || error.cause instanceof HttpError) return
      console.error(`trpc ${path ?? '?'}`, error.cause ?? error)
    }
  })
}
