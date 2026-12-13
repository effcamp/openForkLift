import { connect, connectSchema, disconnect, status } from '@/modules/integration/opengym'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  return json(await status(db, user.id))
})

export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  const input = await body(req, connectSchema)
  return json(await connect(db, user.id, input))
})

export const DELETE = route(async (req) => {
  const { db, user } = await withUser(req)
  await disconnect(db, user.id, new URL(req.url).searchParams.get('removeImported') === '1')
  return json({ ok: true })
})
