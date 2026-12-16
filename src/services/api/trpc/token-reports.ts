/* Problem reports for a scoped token that holds `reports` (`tokenReports.*`): what the MCP server's
   problem report tools call (docs/PROBLEM_REPORTS.md). */
import { router, tokenProcedure } from './init.ts'
import { closeReportInput, listReportsInput, reportIdInput, usageSummaryInput } from './schemas.ts'

export const tokenReportsRouter = router({
  list: tokenProcedure
    .meta({ description: 'The open problem reports, newest first, or the closed ones.' })
    .input(listReportsInput)
    .query(({ ctx, input }) => ({ reports: ctx.ops.tokenReports(ctx.req, ctx.t, 'view').list(input.closed) })),
  get: tokenProcedure
    .meta({ description: 'One problem report: the note, the device, what happened before it, and the screenshot.' })
    .input(reportIdInput)
    .query(({ ctx, input }) => ctx.ops.tokenReports(ctx.req, ctx.t, 'view').get(input.id)),
  close: tokenProcedure
    .meta({ description: 'Closes a problem report with a line on what became of it.' })
    .input(closeReportInput)
    .mutation(({ ctx, input }) => ctx.ops.tokenCloseReport(ctx.req, ctx.t, input.id, input.note)),
  usage: tokenProcedure
    .meta({ description: 'How often each screen and button of the app was used (docs/USAGE_STATS.md).' })
    .input(usageSummaryInput)
    .query(({ ctx, input }) => ctx.ops.tokenUsage(ctx.req, ctx.t, input.days))
})
