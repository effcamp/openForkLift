import { daysInput, intakeSchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, json, query, route } from '@/server/http'
import { once } from '@/server/idempotency'

export const GET = route(async (req) => json(await ops['intakes.list'](await withUser(req), query(req, daysInput))))

export const POST = route(async (req) => {
  const c = await withUser(req)
  return once(req, c.db, c.user.id, async () => ops['intakes.take'](c, await body(req, intakeSchema)))
})
