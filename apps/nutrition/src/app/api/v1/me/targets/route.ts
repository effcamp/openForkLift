import { targetsSchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'
import { clientToday } from '@/server/today'

export const GET = route(async (req) => {
  const c = await withUser(req)
  return json(await ops['targets.get'](c, { date: new URL(req.url).searchParams.get('date') ?? clientToday(null) }))
})

export const PUT = route(async (req) => {
  const c = await withUser(req)
  return json(await ops['targets.set'](c, await body(req, targetsSchema)))
})
