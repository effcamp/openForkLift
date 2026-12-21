/* What a scoped token reads of the health records (`tokenHealth.*`, docs/HEALTH_DATA.md): the MCP server's
   health tools and people's own scripts. `health` reads everything but cycle tracking, which is `cycle`.
   Reading only: nothing here writes. */
import { router, tokenProcedure } from './init.ts'
import { healthDayInput, healthDaysInput, healthRecordsInput, healthSamplesInput } from './schemas.ts'

export const tokenHealthRouter = router({
  overview: tokenProcedure
    .meta({
      description:
        'What health data there is: each record type with its dates, counts, units, the apps that wrote it and the days without any.'
    })
    .query(({ ctx }) => ctx.ops.tokenHealth(ctx.req, ctx.t).overview()),
  days: tokenProcedure
    .meta({
      description:
        'One row per calendar day: steps, sleep, heart rate, energy, workouts, weight. A number nobody measured is missing, never 0.'
    })
    .input(healthDaysInput)
    .query(({ ctx, input }) => ctx.ops.tokenHealth(ctx.req, ctx.t).days(input)),
  day: tokenProcedure
    .meta({ description: 'Everything about one day: its row, the sleep with its stages, and heart rate by the hour.' })
    .input(healthDayInput)
    .query(({ ctx, input }) => ctx.ops.tokenHealth(ctx.req, ctx.t).day(input)),
  samples: tokenProcedure
    .meta({ description: 'Heart rate and other readings over time, averaged into buckets or one by one.' })
    .input(healthSamplesInput)
    .query(({ ctx, input }) => ctx.ops.tokenHealth(ctx.req, ctx.t).samples(input)),
  records: tokenProcedure
    .meta({ description: 'The records of one type as the phone sent them, a page at a time.' })
    .input(healthRecordsInput)
    .query(({ ctx, input }) => ctx.ops.tokenHealth(ctx.req, ctx.t).records(input))
})
