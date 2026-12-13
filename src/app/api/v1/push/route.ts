import { subscriptionCount, vapidKeys } from '@/modules/push/service'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ publicKey: (await vapidKeys(db)).publicKey, devices: await subscriptionCount(db, user.id) })
})
