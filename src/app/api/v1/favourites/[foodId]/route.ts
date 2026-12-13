import { setFavourite } from '@/modules/diary/service'
import { withUser, type Params } from '@/server/api'
import { json, route } from '@/server/http'

export const PUT = route<Params<{ foodId: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  await setFavourite(db, user.id, (await params).foodId, true)
  return json({ favourite: true })
})

export const DELETE = route<Params<{ foodId: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  await setFavourite(db, user.id, (await params).foodId, false)
  return json({ favourite: false })
})
