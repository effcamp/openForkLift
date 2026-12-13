import { parseRange } from '@/modules/analytics/service'
import { coachView } from '@/modules/integration/service'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

/** The coach's read-only view behind a share link (bearer token with coach:read). */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req, 'coach:read')
  const { from: asked, to } = parseRange(new URL(req.url).searchParams)
  // the link promises four weeks, so that is all it shows, whatever range is asked for
  const earliest = new Date(Date.parse(to + 'T12:00:00Z') - 27 * 86_400_000).toISOString().slice(0, 10)
  const from = asked < earliest ? earliest : asked
  return json(await coachView(db, user, from, to))
})
