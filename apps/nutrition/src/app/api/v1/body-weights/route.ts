import { listWeights, parseRange, upsertWeight, weightSchema } from '@/modules/analytics/service'
import { once } from '@/server/idempotency'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const { from, to } = parseRange(new URL(req.url).searchParams)
  return json({ items: await listWeights(db, user.id, from, to) })
})

export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  return once(req, db, user.id, async () => {
    const row = await upsertWeight(db, user.id, await body(req, weightSchema))
    return json({ item: { id: row.id, date: row.date, weightKg: row.weightKg, note: row.note } }, { status: 201 })
  })
})
