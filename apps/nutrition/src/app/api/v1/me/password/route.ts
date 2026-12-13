import { changePassword, changePasswordSchema } from '@/modules/account/service'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

export const POST = route(async (req) => {
  const { db, user, auth } = await withUser(req)
  await changePassword(db, user, await body(req, changePasswordSchema), auth.sessionId)
  return json({ ok: true })
})
