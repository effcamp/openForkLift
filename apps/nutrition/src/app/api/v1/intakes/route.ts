import { z } from 'zod'
import { intakeSchema, listIntakes, logIntake } from '@/modules/supplements/service'
import { once } from '@/server/idempotency'
import { withUser } from '@/server/api'
import { body, json, query, route } from '@/server/http'

const range = z.object({ from: z.iso.date(), to: z.iso.date() })

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const { from, to } = query(req, range)
  return json({ items: await listIntakes(db, user, from, to) })
})

export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  return once(req, db, user.id, async () => {
    const row = await logIntake(db, user, await body(req, intakeSchema))
    const { userId: _u, ...intake } = row
    return json({ intake }, { status: 201 })
  })
})
