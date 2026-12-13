import { foodDto, pendingContributions } from '@/modules/foods/service'
import { withAdmin } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db } = await withAdmin(req)
  return json({ items: (await pendingContributions(db)).map(foodDto) })
})
