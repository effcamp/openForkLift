import { ops } from '@/ops'
import { withUser, type Params } from '@/server/api'
import { json, route } from '@/server/http'

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  return json(await ops['savedMeals.remove'](c, await params))
})
