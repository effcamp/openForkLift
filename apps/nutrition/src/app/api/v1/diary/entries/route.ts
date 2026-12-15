import { addEntrySchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, route } from '@/server/http'
import { once } from '@/server/idempotency'

export const POST = route(async (req) => {
  const c = await withUser(req)
  return once(req, c.db, c.user.id, async () => ops['diary.add'](c, await body(req, addEntrySchema)))
})
