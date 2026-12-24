/* The API as tRPC procedures, served at /api/trpc: what the app and the MCP server call. Each one
   calls an operation of server.ts's `ops`.

   Queries are GET (/api/trpc/health.cursors?input=...), mutations POST with a JSON body, and both take
   batches (/api/trpc/auth.me,system.config?batch=1). Login, sign-up, the password change, OAuth,
   photo and video uploads and the food export are REST routes: they set cookies, or take or give
   bytes. So are the health check (the container's) and the nudge check (Android's background job).

   The app imports `AppRouter` (a type only) for its client. */
import type { inferRouterInputs, inferRouterOutputs } from '@trpc/server'
import { BUILT_IN_VERSION, builtInCatalogue, builtInTexts } from '@forklift/exercise-catalogue'
import { foodRouter } from './food/router.ts'
import { tokenFoodRouter } from './token-food.ts'
import { tokenHealthRouter } from './token-health.ts'
import { tokenReportsRouter } from './token-reports.ts'
import { publicProcedure, router, sessionProcedure, tokenProcedure } from './init.ts'
import {
  activityInput,
  cancelRestTimerInput,
  createTokenInput,
  healthCursorsInput,
  healthUploadInput,
  heartDayInput,
  heartDaysInput,
  heartLineInput,
  pushEndpointInput,
  pushSubscribeInput,
  reportInput,
  restTimerInput,
  revokeSessionInput,
  revokeTokensInput,
  switchUnitInput,
  syncExchangeInput,
  tokenWriteInput,
  usageInput
} from './schemas.ts'

export const appRouter = router({
  system: router({
    config: publicProcedure
      .meta({
        description:
          'What the sign-in screen needs: whether sign-up is open, whether this request is signed in, the server’s features.'
      })
      .query(({ ctx }) => ctx.ops.config(ctx.session()))
  }),

  auth: router({
    me: sessionProcedure
      .meta({
        description: 'The signed-in profile.'
      })
      .query(({ ctx }) => ctx.ops.me(ctx.s)),
    logout: publicProcedure.meta({ description: 'Ends this session or device token.' }).mutation(({ ctx }) => {
      const out = ctx.ops.logout(ctx.req, ctx.session())
      ctx.res.appendHeader('Set-Cookie', ctx.ops.clearCookie)
      return out
    }),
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
    signins: sessionProcedure
      .meta({ description: 'The last 20 sign-ins and failed attempts, newest first.' })
      .query(({ ctx }) => ctx.ops.signins(ctx.s)),
    sessions: sessionProcedure
      .meta({ description: 'Every browser and phone signed in, this one marked.' })
      .query(({ ctx }) => ctx.ops.sessions(ctx.s)),
    revokeSession: sessionProcedure
      .meta({ description: 'Signs one browser or phone out.' })
      .input(revokeSessionInput)
      .mutation(({ ctx, input }) => ctx.ops.revokeSession(ctx.req, ctx.s, input.id)),
    password: sessionProcedure
      .meta({ description: 'Whether the profile has a password, and when it was set.' })
      .query(({ ctx }) => ctx.ops.passwordStatus(ctx.user))
  }),

  // Settings → API tokens, made and revoked with a session.
  tokens: router({
    list: sessionProcedure
      .meta({
        description:
          'The profile’s scoped tokens (never their secrets), and the categories and lifetimes a new one can have.'
      })
      .query(({ ctx }) => ctx.ops.tokens(ctx.user)),
    create: sessionProcedure
      .meta({ description: 'Makes a scoped token. Its secret is in the answer, once.' })
      .input(createTokenInput)
      .mutation(({ ctx, input }) => ctx.ops.createToken(ctx.req, ctx.user, input)),
    revoke: sessionProcedure
      .meta({ description: 'Revokes one scoped token, or all of them.' })
      .input(revokeTokensInput)
      .mutation(({ ctx, input }) => ctx.ops.revokeTokens(ctx.req, ctx.user, input.id ?? null))
  }),

  // What a scoped token reads and writes: the MCP server's way in.
  tokenData: router({
    me: tokenProcedure
      .meta({ description: 'Whose profile the token belongs to, and what it may do.' })
      .query(({ ctx }) => ctx.ops.tokenMe(ctx.t)),
    get: tokenProcedure
      .meta({ description: 'The part of the profile the token may read, and the revision to write back over.' })
      .query(({ ctx }) => ctx.ops.tokenData(ctx.t)),
    rev: tokenProcedure
      .meta({ description: 'The profile’s current revision, to tell whether it changed without reading it.' })
      .query(({ ctx }) => ctx.ops.tokenRev(ctx.t)),
    put: tokenProcedure
      .meta({ description: 'Writes the keys the token may change, over the revision it read.' })
      .input(tokenWriteInput)
      .mutation(({ ctx, input }) => ctx.ops.tokenWrite(ctx.req, ctx.t, input))
  }),

  // What a scoped token reads and writes of the food: the MCP server's food tools.
  tokenFood: tokenFoodRouter,

  // Per-record sync (docs/design/SYNC.md), the owner's only.
  sync: router({
    exchange: sessionProcedure
      .meta({
        description:
          'Writes the records the device edited, each if it is the later edit, and answers all that was written since its cursor. All of it or nothing.'
      })
      .input(syncExchangeInput)
      .mutation(({ ctx, input }) => ctx.ops.syncExchange(ctx.user, input)),
    switchUnit: sessionProcedure
      .meta({
        description:
          'Puts the whole profile in kg or lb, all of it or nothing. The converted records come with the next exchange.'
      })
      .input(switchUnitInput)
      .mutation(({ ctx, input }) => ctx.ops.switchUnit(ctx.user, input))
  }),

  // What the phone reads from Health Connect (docs/HEALTH_DATA.md), the owner's only. A token reads it through
  // tokenHealth below, and never writes it.
  health: router({
    cursors: sessionProcedure
      .meta({ description: 'How far this phone has got with each kind of health record.' })
      .input(healthCursorsInput)
      .query(({ ctx, input }) => ctx.ops.healthCursors(ctx.user, input.source)),
    upload: sessionProcedure
      .meta({
        description:
          'Keeps a batch of health records and the cursor after it, or nothing when the server is at another cursor.'
      })
      .input(healthUploadInput)
      .mutation(({ ctx, input }) => ctx.ops.healthUpload(ctx.user, input)),
    heart: sessionProcedure
      .meta({ description: 'The usual resting heart rate, and since when there are heart rate readings.' })
      .query(({ ctx }) => ctx.ops.healthHeart(ctx.req, ctx.user).about()),
    heartDays: sessionProcedure
      .meta({ description: 'The minutes in each heart rate zone, day by day. A day without readings is left out.' })
      .input(heartDaysInput)
      .query(({ ctx, input }) => ctx.ops.healthHeart(ctx.req, ctx.user).days(input)),
    heartResting: sessionProcedure
      .meta({ description: 'The resting heart rate of each day there is one, from one app a day.' })
      .query(({ ctx }) => ctx.ops.healthHeart(ctx.req, ctx.user).resting()),
    heartDay: sessionProcedure
      .meta({ description: 'The heart rate of one day by the minute, with its workouts, activities and sleep.' })
      .input(heartDayInput)
      .query(({ ctx, input }) => ctx.ops.healthHeart(ctx.req, ctx.user).day(input)),
    heartLine: sessionProcedure
      .meta({ description: 'The heart rate over a workout, averaged by ten seconds or more.' })
      .input(heartLineInput)
      .query(({ ctx, input }) => ctx.ops.healthHeart(ctx.req, ctx.user).line(input))
  }),

  push: router({
    publicKey: publicProcedure
      .meta({ description: 'The server’s VAPID public key, to subscribe a browser to its pushes.' })
      .query(({ ctx }) => ctx.ops.pushPublicKey()),
    subscribe: sessionProcedure
      .meta({ description: 'Keeps this browser’s push subscription, filed under this device.' })
      .input(pushSubscribeInput)
      .mutation(({ ctx, input }) => ctx.ops.pushSubscribe(ctx.user, input)),
    status: sessionProcedure
      .meta({ description: 'Whether the server still holds this subscription, and which device it is filed under.' })
      .input(pushEndpointInput)
      .query(({ ctx, input }) => ctx.ops.pushStatus(ctx.user, input.endpoint)),
    unsubscribe: sessionProcedure
      .meta({ description: 'Forgets a push subscription.' })
      .input(pushEndpointInput)
      .mutation(({ ctx, input }) => ctx.ops.pushUnsubscribe(ctx.user, input.endpoint)),
    test: sessionProcedure
      .meta({ description: 'Sends a test push to every subscribed device.' })
      .mutation(({ ctx }) => ctx.ops.pushTest(ctx.user)),
    restTimer: sessionProcedure
      .meta({ description: 'Sends a push when the rest ends, to the device that started it.' })
      .input(restTimerInput)
      .mutation(({ ctx, input }) => {
        ctx.ops.restTimerBudget(ctx.user)
        return ctx.ops.restTimer(ctx.user, input)
      }),
    cancelRestTimer: sessionProcedure
      .meta({ description: 'Cancels the rest timer’s push.' })
      .input(cancelRestTimerInput)
      .mutation(({ ctx, input }) => ctx.ops.cancelRestTimer(ctx.user, input.deviceId))
  }),

  // The exercise catalogue this server was built with (@forklift/exercise-catalogue, #252). The app
  // has one built in and downloads this one when its serial is higher; so does the MCP server. Open
  // to anyone, like the app's own files: it is the repository's public data, nobody's profile.
  exercises: router({
    version: publicProcedure
      .meta({
        description:
          'The version of the server’s exercise catalogue: a serial that goes up with every change, and a hash of its content.'
      })
      .query(() => BUILT_IN_VERSION),
    catalogue: publicProcedure
      .meta({
        description:
          'The server’s exercise catalogue: every exercise (ids never change), the ids that stand for another exercise, and the muscles each one trains.'
      })
      .query(() => builtInCatalogue()),
    texts: publicProcedure
      .meta({ description: 'The steps and the description of every exercise in the server’s catalogue, by id.' })
      .query(() => builtInTexts())
  }),

  // Nutrition's operations, the owner's only.
  food: foodRouter,

  // Problem reports from the app (reports.ts).
  reports: router({
    send: sessionProcedure
      .meta({ description: 'Keeps a problem report, and files it as a GitHub issue when that is set up.' })
      .input(reportInput)
      .mutation(({ ctx, input }) => ctx.ops.sendReport(ctx.user, input)),
    status: sessionProcedure
      .meta({ description: 'The GitHub repository problem reports are published in, if any, and how many wait.' })
      .query(({ ctx }) => ctx.ops.reportsStatus(ctx.user))
  }),
  // Read and closed by whoever works on them, with a token.
  tokenReports: tokenReportsRouter,
  // What the phone sent of Health Connect, read back.
  tokenHealth: tokenHealthRouter,

  usage: router({
    add: sessionProcedure
      .meta({ description: 'Adds how often screens and buttons of the app were used, when the server counts that.' })
      .input(usageInput)
      .mutation(({ ctx, input }) => ctx.ops.addUsage(ctx.user, input.client, input.counts))
  }),

  activity: sessionProcedure
    .meta({ description: 'The live-workout heartbeat: what is being trained now, or that it stopped.' })
    .input(activityInput)
    .mutation(({ ctx, input }) => ctx.ops.activity(ctx.user, input))
})

/** The whole API's types, for the app's tRPC client and the MCP server (src/services/mcp/api-client.ts). */
export type AppRouter = typeof appRouter
/** What each procedure takes, and what it answers, by path: `AppRouterOutputs['tokenData']['get']`. */
export type AppRouterInputs = inferRouterInputs<AppRouter>
export type AppRouterOutputs = inferRouterOutputs<AppRouter>
