/* The tRPC setup the API's procedures are built from (router.ts): the request context, how a refusal
   becomes a tRPC error, and the three ways in (anyone, a signed-in session, a scoped token).

   The operations themselves are server.ts's `ops`. An HttpError they throw (http-error.ts) is
   answered with its own status and message, and its `code` (the one a client switches on, such as
   'records-not-ready') and any extra fields go in the error's `data`. Anything else is a real 500:
   logged by the handler, and answered as 'server error' without its message or stack. */
import type { IncomingMessage, ServerResponse } from 'node:http'
import { initTRPC, TRPCError } from '@trpc/server'
import type { TRPC_ERROR_CODE_KEY } from '@trpc/server'
import { CONTRACT } from '@forklift/contract/breaking'
import { ZodError } from 'zod'
import { HttpError } from '../http-error.ts'
import type { Ops } from '../server.ts'

/** The session behind a request (server.ts sessionOf): the cookie, or the phone's device token. */
export type Session = NonNullable<ReturnType<Ops['sessionOf']>>

export interface Context {
  req: IncomingMessage
  res: ServerResponse
  ops: Ops
  /** The request's session, looked up once however many procedures a batch calls. */
  session: () => Session | null
}

/** What a procedure says about itself beyond its input schema: one sentence for people and for
 * the MCP tools generated from it later. */
export interface Meta {
  description: string
}

const STATUS_CODE: Record<number, TRPC_ERROR_CODE_KEY> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  422: 'UNPROCESSABLE_CONTENT',
  429: 'TOO_MANY_REQUESTS',
  502: 'BAD_GATEWAY',
  503: 'SERVICE_UNAVAILABLE',
  504: 'GATEWAY_TIMEOUT'
}

const t = initTRPC
  .context<Context>()
  .meta<Meta>()
  .create({
    // Never a stack trace in an answer, whatever NODE_ENV says.
    isDev: false,
    errorFormatter({ shape, error }) {
      const app = error.cause instanceof HttpError ? error.cause : null
      const zod = error.cause instanceof ZodError ? error.cause : null
      return {
        ...shape,
        message: app
          ? app.message
          : zod
            ? 'invalid input'
            : error.code === 'INTERNAL_SERVER_ERROR'
              ? 'server error'
              : shape.message,
        data: {
          ...shape.data,
          httpStatus: app ? app.status : shape.data.httpStatus,
          /** The code a client switches on, such as 'locked', 'base-rev', ... */
          appCode: app?.code ?? null,
          /** The refusal's other fields: `retryAfter`, a conflict's `rev` and `state`. */
          extra: app?.extra ?? null,
          /** What the input schema refused, field by field. */
          issues: zod ? zod.issues.map(i => ({ path: i.path.map(String), message: i.message })) : null
        }
      }
    }
  })

export const router = t.router
export const createCallerFactory = t.createCallerFactory

// An HttpError from an operation becomes the tRPC error of its status, and its headers
// (Retry-After, WWW-Authenticate) go on the answer. Every answer also waits for the save in flight,
// as every REST answer does (json() in server.ts): a change is in the database before the client
// hears of it.
export function toTrpcError(e: HttpError, res: ServerResponse): TRPCError {
  if (!res.headersSent) for (const [k, v] of Object.entries(e.headers ?? {})) res.setHeader(k, v)
  return new TRPCError({ code: STATUS_CODE[e.status] ?? 'INTERNAL_SERVER_ERROR', message: e.message, cause: e })
}
const answer = t.middleware(async ({ ctx, next }) => {
  const result = await next()
  await ctx.ops.settled()
  if (!result.ok && result.error.cause instanceof HttpError) throw toTrpcError(result.error.cause, ctx.res)
  return result
})

/* An app from before a breaking change, or one newer than this server, does not sync and does not change
   food (docs/API_CONTRACT.md): it may send or read something the other side takes wrong. A 503, which
   every app treats as "later": what it has waits on the device and goes out once both are up to date.
   The rest still answers, so signing in, looking things up and sending a problem report work. The app
   says its contract in the address (a header would need the CORS consent of older servers); one that
   says nothing is from before there were any breaking changes. */
const waits = (path: string, type: string) =>
  path.startsWith('sync.') || (type === 'mutation' && path.startsWith('food.'))
const sameContract = t.middleware(({ ctx, path, type, next }) => {
  if (waits(path, type)) {
    const said = new URL(ctx.req.url ?? '', 'http://localhost').searchParams.get('contract')
    if (Number(said ?? 0) !== CONTRACT)
      throw new HttpError(503, 'the app and the server are of different versions', {
        code: 'contract',
        extra: { contract: CONTRACT }
      })
  }
  return next()
})

/** Anyone: the sign-in screen's config, the health check, the push key. */
export const publicProcedure = t.procedure.use(answer).use(sameContract)

/** A signed-in browser or paired phone: the app's own calls. */
export const sessionProcedure = publicProcedure.use(({ ctx, next }) => {
  const s = ctx.session()
  if (!s) throw new HttpError(401, 'not signed in')
  return next({ ctx: { s, user: s.user } })
})

/** A scoped token (Settings → API tokens, src/services/api/tokens.ts): the MCP server and other programs. Never
 * a session: a token reaches these procedures only. */
export const tokenProcedure = publicProcedure.use(async ({ ctx, next }) =>
  next({ ctx: { t: await ctx.ops.token(ctx.req) } })
)
