import { userServingSchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

/** All of this person's own portions (a short list), so the food sheet can offer them at once. */
export const GET = route(async (req) => json(await ops['servings.list'](await withUser(req))))

export const POST = route(async (req) => {
  const c = await withUser(req)
  return json(await ops['servings.add'](c, await body(req, userServingSchema)), { status: 201 })
})
