import { removeMyServing } from '@/modules/foods/servings'
import { withUser, type Params } from '@/server/api'
import { json, route } from '@/server/http'

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  await removeMyServing(db, user.id, (await params).id)
  return json({ ok: true })
})
