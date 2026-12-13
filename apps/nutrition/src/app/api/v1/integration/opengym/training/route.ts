import { parseRange } from '@/modules/analytics/service'
import { syncIfStale, training } from '@/modules/integration/opengym'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const { from, to } = parseRange(new URL(req.url).searchParams)
  await syncIfStale(db, user.id)
  return json(await training(db, user.id, from, to))
})
