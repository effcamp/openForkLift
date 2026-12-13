// "Send a test notification" (Settings, Notifications): one push to the caller's own devices, now.
import { sendTest } from '@/modules/push/service'
import { withUser } from '@/server/api'
import { json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  limit('pushTest', user.id, LIMITS.pushTest)
  return json({ sent: await sendTest(db, user) })
})
