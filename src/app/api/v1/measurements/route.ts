import { listMeasurements, measurementSchema, parseRange, upsertMeasurement } from '@/modules/analytics/service'
import { once } from '@/server/idempotency'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const { from, to } = parseRange(new URL(req.url).searchParams)
  return json({ items: await listMeasurements(db, user.id, from, to) })
})

export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  return once(req, db, user.id, async () => json({ item: await upsertMeasurement(db, user.id, await body(req, measurementSchema)) }, { status: 201 }))
})
