/* The API as tRPC procedures, served at /api/trpc beside the REST routes (server.ts) while the
   app moves over. Each one calls the same operation its REST route does (server.ts `ops`), so
   both answer alike; the REST route each mirrors is named in its description's comment.

   Queries are GET (/api/trpc/sync.pull?input=...), mutations POST with a JSON body, and both take
   batches (/api/trpc/auth.me,system.config?batch=1). Login, sign-up, the password change, OAuth,
   photo and video uploads and the food export stay REST only: they set cookies, or take or give
   bytes.

   The app imports `AppRouter` (a type only) for its client. */
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server'
import { HttpError } from '../http-error.ts'
import { foodRouter } from './food/router.ts'
import { tokenFoodRouter } from './token-food.ts'
import { publicProcedure, router, sessionProcedure, tokenProcedure } from './init.ts'
import {
  activityInput,
  cancelRestTimerInput,
  createTokenInput,
  nudgeCheckInput,
  pushEndpointInput,
  pushSubscribeInput,
  restTimerInput,
  revokeSessionInput,
  revokeTokensInput,
  syncPullInput,
  syncPushInput,
  tokenWriteInput
} from './schemas.ts'

export const appRouter = router({
  system: router({
    // GET /api/health
    health: publicProcedure
      .meta({ description: 'Whether the server is up and can write its data folder.' })
      .query(({ ctx }) => {
        const h = ctx.ops.health()
        // A 503, as GET /api/health answers: what a health check reads is the status.
        if (!h.ok) throw new HttpError(503, 'the data folder is not writable', { code: 'not-writable', extra: h })
        return h
      }),
    // GET /api/config
    config: publicProcedure
      .meta({
        description:
          'What the sign-in screen needs: whether sign-up is open, whether this request is signed in, the server’s features.'
      })
      .query(({ ctx }) => ctx.ops.config(ctx.session()))
  }),

  auth: router({
    // GET /api/me
    me: sessionProcedure
      .meta({
        description:
          'The signed-in profile, and a paired phone’s replacement device token when its own is due to rotate.'
      })
      .query(({ ctx }) => ctx.ops.me(ctx.s)),
    // POST /api/logout
    logout: publicProcedure.meta({ description: 'Ends this session or device token.' }).mutation(({ ctx }) => {
      const out = ctx.ops.logout(ctx.req, ctx.session())
      ctx.res.appendHeader('Set-Cookie', ctx.ops.clearCookie)
      return out
    }),
    // POST /api/logout/all
    logoutAll: sessionProcedure
      .meta({
        description: 'Signs out everywhere: every session, device token, scoped token and assistant connection.'
      })
      .mutation(({ ctx }) => {
        const out = ctx.ops.logoutAll(ctx.req, ctx.s)
        ctx.res.appendHeader('Set-Cookie', ctx.ops.clearCookie)
        return out
      })
  }),

  account: router({
    // GET /api/signins
    signins: sessionProcedure
      .meta({ description: 'The last 20 sign-ins and failed attempts, newest first.' })
      .query(({ ctx }) => ctx.ops.signins(ctx.s)),
    // GET /api/sessions
    sessions: sessionProcedure
      .meta({ description: 'Every browser and phone signed in, this one marked.' })
      .query(({ ctx }) => ctx.ops.sessions(ctx.s)),
    // POST /api/sessions/revoke
    revokeSession: sessionProcedure
      .meta({ description: 'Signs one browser or phone out.' })
      .input(revokeSessionInput)
      .mutation(({ ctx, input }) => ctx.ops.revokeSession(ctx.req, ctx.s, input.id)),
    // GET /api/account/password
    password: sessionProcedure
      .meta({ description: 'Whether the profile has a password, and when it was set.' })
      .query(({ ctx }) => ctx.ops.passwordStatus(ctx.user))
  }),

  // Settings → API tokens, made and revoked with a session.
  tokens: router({
    // GET /api/tokens
    list: sessionProcedure
      .meta({
        description:
          'The profile’s scoped tokens (never their secrets), and the categories and lifetimes a new one can have.'
      })
      .query(({ ctx }) => ctx.ops.tokens(ctx.user)),
    // POST /api/tokens
    create: sessionProcedure
      .meta({ description: 'Makes a scoped token. Its secret is in the answer, once.' })
      .input(createTokenInput)
      .mutation(({ ctx, input }) => ctx.ops.createToken(ctx.req, ctx.user, input)),
    // POST /api/tokens/revoke
    revoke: sessionProcedure
      .meta({ description: 'Revokes one scoped token, or all of them.' })
      .input(revokeTokensInput)
      .mutation(({ ctx, input }) => ctx.ops.revokeTokens(ctx.req, ctx.user, input.id ?? null))
  }),

  // What a scoped token reads and writes: the MCP server's way in.
  tokenData: router({
    // GET /api/token/me
    me: tokenProcedure
      .meta({ description: 'Whose profile the token belongs to, and what it may do.' })
      .query(({ ctx }) => ctx.ops.tokenMe(ctx.t)),
    // GET /api/token/data
    get: tokenProcedure
      .meta({ description: 'The part of the profile the token may read, and the revision to write back over.' })
      .query(({ ctx }) => ctx.ops.tokenData(ctx.t)),
    // GET /api/token/data/rev
    rev: tokenProcedure
      .meta({ description: 'The profile’s current revision, to tell whether it changed without reading it.' })
      .query(({ ctx }) => ctx.ops.tokenRev(ctx.t)),
    // PUT /api/token/data
    put: tokenProcedure
      .meta({ description: 'Writes the keys the token may change, over the revision it read.' })
      .input(tokenWriteInput)
      .mutation(({ ctx, input }) => ctx.ops.tokenWrite(ctx.req, ctx.t, input))
  }),

  // What a scoped token reads of the food diary: the MCP server's food tools.
  tokenFood: tokenFoodRouter,

  nudge: router({
    // GET /api/nudge-check
    check: sessionProcedure
      .meta({
        description: 'Whether a day was trained or excused, and whether the missed-day nudge would still go out.'
      })
      .input(nudgeCheckInput)
      .query(({ ctx, input }) => ctx.ops.nudgeCheck(ctx.user, input.date))
  }),

  // Per-record sync (docs/WAVE3.md), the owner's only.
  sync: router({
    // GET /api/gym/sync
    pull: sessionProcedure
      .meta({ description: 'Every record written after the cursor, oldest first, a page at a time.' })
      .input(syncPullInput)
      .query(({ ctx, input }) => ctx.ops.syncPull(ctx.user, input.since, input.limit)),
    // POST /api/gym/sync
    push: sessionProcedure
      .meta({ description: 'Writes the device’s changes, each over the version it last saw.' })
      .input(syncPushInput)
      .mutation(({ ctx, input }) => ctx.ops.syncPush(ctx.user, input.changes))
  }),

  push: router({
    // GET /api/push/public-key
    publicKey: publicProcedure
      .meta({ description: 'The server’s VAPID public key, to subscribe a browser to its pushes.' })
      .query(({ ctx }) => ctx.ops.pushPublicKey()),
    // POST /api/push/subscribe
    subscribe: sessionProcedure
      .meta({ description: 'Keeps this browser’s push subscription, filed under this device.' })
      .input(pushSubscribeInput)
      .mutation(({ ctx, input }) => ctx.ops.pushSubscribe(ctx.user, input)),
    // GET /api/push/status
    status: sessionProcedure
      .meta({ description: 'Whether the server still holds this subscription, and which device it is filed under.' })
      .input(pushEndpointInput)
      .query(({ ctx, input }) => ctx.ops.pushStatus(ctx.user, input.endpoint)),
    // POST /api/push/unsubscribe
    unsubscribe: sessionProcedure
      .meta({ description: 'Forgets a push subscription.' })
      .input(pushEndpointInput)
      .mutation(({ ctx, input }) => ctx.ops.pushUnsubscribe(ctx.user, input.endpoint)),
    // POST /api/push/test
    test: sessionProcedure
      .meta({ description: 'Sends a test push to every subscribed device.' })
      .mutation(({ ctx }) => ctx.ops.pushTest(ctx.user)),
    // POST /api/push/rest-timer
    restTimer: sessionProcedure
      .meta({ description: 'Sends a push when the rest ends, to the device that started it.' })
      .input(restTimerInput)
      .mutation(({ ctx, input }) => {
        ctx.ops.restTimerBudget(ctx.user)
        return ctx.ops.restTimer(ctx.user, input)
      }),
    // POST /api/push/rest-timer/cancel
    cancelRestTimer: sessionProcedure
      .meta({ description: 'Cancels the rest timer’s push.' })
      .input(cancelRestTimerInput)
      .mutation(({ ctx, input }) => ctx.ops.cancelRestTimer(ctx.user, input.deviceId))
  }),

  // /api/nutrition/v1/*, the owner's only.
  food: foodRouter,

  // POST /api/activity
  activity: sessionProcedure
    .meta({ description: 'The live-workout heartbeat: what is being trained now, or that it stopped.' })
    .input(activityInput)
    .mutation(({ ctx, input }) => ctx.ops.activity(ctx.user, input))
})

/** The whole API's types, for the app's tRPC client and the MCP server (mcp/src/api-client.ts). */
export type AppRouter = typeof appRouter
/** What each procedure takes, and what it answers, by path: `AppRouterOutputs['tokenData']['get']`. */
export type AppRouterInputs = inferRouterInputs<AppRouter>
export type AppRouterOutputs = inferRouterOutputs<AppRouter>
