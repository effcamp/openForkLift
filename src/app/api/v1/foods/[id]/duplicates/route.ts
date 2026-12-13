import { findDuplicates, foodDto } from '@/modules/foods/service'
import { withUser, type Params } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const { id } = await params
  return json({ candidates: (await findDuplicates(db, user.id, id)).map(foodDto) })
})
