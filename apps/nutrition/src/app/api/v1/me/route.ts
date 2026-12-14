import { updateMe, updateMeSchema } from '@/modules/account/service'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'
import { publicUser } from '@/server/session'

export const GET = route(async (req) => {
  const { user } = await withUser(req)
  return json({ user: publicUser(user) })
})

export const PATCH = route(async (req) => {
  const { db, user } = await withUser(req)
  const input = await body(req, updateMeSchema)
  return json({ user: publicUser(await updateMe(db, user, input)) })
})
