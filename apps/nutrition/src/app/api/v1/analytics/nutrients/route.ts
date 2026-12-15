import { parseRange } from '@/modules/analytics/service'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

/** Vitamins and minerals over a date range against reference values, with data coverage. */
export const GET = route(async (req) => {
  const c = await withUser(req)
  return json(await ops['analytics.nutrients'](c, parseRange(new URL(req.url).searchParams)))
})
