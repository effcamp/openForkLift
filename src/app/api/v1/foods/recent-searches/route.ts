import { recentSearchList } from '@/modules/foods/service'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ items: await recentSearchList(db, user.id) })
})
