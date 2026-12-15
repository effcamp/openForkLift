import { contributionSchema } from '@contract/schemas'
import { searchSchema } from '@/modules/foods/service'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, json, query, route } from '@/server/http'

export const GET = route(async (req) => {
  const c = await withUser(req)
  const remember = new URL(req.url).searchParams.get('remember') === '1'
  return json(await ops['foods.search'](c, { ...query(req, searchSchema), remember }))
})

/** Contribute a missing product. Visible to its author right away, to everyone after review. */
export const POST = route(async (req) => {
  const c = await withUser(req)
  return json(await ops['foods.create'](c, await body(req, contributionSchema)), { status: 201 })
})
