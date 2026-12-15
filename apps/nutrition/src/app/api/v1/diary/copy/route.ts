import { copySchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, route } from '@/server/http'
import { once } from '@/server/idempotency'

/** Copy a previous meal, or repeat a whole day when no meal is given. */
export const POST = route(async (req) => {
  const c = await withUser(req)
  return once(req, c.db, c.user.id, async () => ops['diary.copy'](c, await body(req, copySchema)))
})
