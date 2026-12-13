import { applyPlan, autoplanSchema, planDay, planDto } from '@/modules/diary/autoplan'
import { entryDto } from '@/modules/diary/service'
import { once } from '@/server/idempotency'
import { withUser } from '@/server/api'
import { HttpError, body, json, route } from '@/server/http'

import { clientToday } from '@/server/today'

/** A proposed day from your own meals; `variant` shuffles through the other good ones. */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const q = autoplanSchema.safeParse(Object.fromEntries(new URL(req.url).searchParams))
  if (!q.success) throw new HttpError(400, 'invalid_query', q.error.issues[0]?.message ?? 'Invalid query')
  return json(planDto(await planDay(db, user, q.data.date, q.data.variant, clientToday(q.data.today))))
})

export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  return once(req, db, user.id, async () => {
    const input = await body(req, autoplanSchema)
    const entries = await applyPlan(db, user, input.date, input.variant, clientToday(input.today))
    return json({ entries: entries.map(entryDto) }, { status: 201 })
  })
})
