import { createRecipeSchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'
import { once } from '@/server/idempotency'

export const GET = route(async (req) => json(await ops['recipes.list'](await withUser(req))))

export const POST = route(async (req) => {
  const c = await withUser(req)
  return once(req, c.db, c.user.id, async () => ops['recipes.create'](c, await body(req, createRecipeSchema)))
})
