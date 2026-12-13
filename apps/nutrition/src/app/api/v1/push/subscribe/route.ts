import { z } from 'zod'
import { subscribe, subscribeSchema, unsubscribe } from '@/modules/push/service'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  await subscribe(db, user, await body(req, subscribeSchema), req.headers.get('user-agent'))
  return json({ ok: true }, { status: 201 })
})

export const DELETE = route(async (req) => {
  const { db, user } = await withUser(req)
  const { endpoint } = await body(req, z.object({ endpoint: z.string().max(1000) }))
  await unsubscribe(db, user.id, endpoint)
  return json({ ok: true })
})
