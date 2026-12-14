import { copyEntries, copySchema, entryDto } from '@/modules/diary/service'
import { once } from '@/server/idempotency'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

/** Copy a previous meal, or repeat a whole day when no meal is given. */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  return once(req, db, user.id, async () => {
    const entries = await copyEntries(db, user, await body(req, copySchema))
    return json({ entries: entries.map(entryDto) }, { status: 201 })
  })
})
