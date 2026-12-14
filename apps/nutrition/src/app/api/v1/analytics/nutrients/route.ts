import { nutrientReport, parseRange } from '@/modules/analytics/service'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

/** Vitamins and minerals over a date range against reference values, with data coverage. */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const { from, to } = parseRange(new URL(req.url).searchParams)
  const r = await nutrientReport(db, user, from, to)
  // summary:read promises totals, not individual foods: a token gets no "main sources" names
  return json(r)
})
