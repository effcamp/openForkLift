import { userSupplementSchema } from '@contract/schemas'
import { supplementSearchSchema } from '@/modules/supplements/service'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, json, query, route } from '@/server/http'

export const GET = route(async (req) => json(await ops['supplements.search'](await withUser(req), query(req, supplementSearchSchema))))

/** Add your own product from its label. */
export const POST = route(async (req) => {
  const c = await withUser(req)
  return json(await ops['supplements.create'](c, await body(req, userSupplementSchema)), { status: 201 })
})
