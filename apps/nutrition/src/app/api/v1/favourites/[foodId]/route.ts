import { ops } from '@/ops'
import { withUser, type Params } from '@/server/api'
import { json, route } from '@/server/http'

export const PUT = route<Params<{ foodId: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  return json(await ops['favourites.set'](c, { foodId: (await params).foodId, on: true }))
})

export const DELETE = route<Params<{ foodId: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  return json(await ops['favourites.set'](c, { foodId: (await params).foodId, on: false }))
})
