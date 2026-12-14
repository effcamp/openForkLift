import {
  deleteUserSupplement,
  getSupplement,
  supplementDto,
  updateUserSupplement,
  userSupplementSchema
} from '@/modules/supplements/service'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const r = await getSupplement(db, user.id, (await params).id)
  return json({ supplement: supplementDto(r.supplement, r.ingredients) })
})

export const PUT = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const r = await updateUserSupplement(db, user, (await params).id, await body(req, userSupplementSchema))
  return json({ supplement: supplementDto(r.supplement, r.ingredients) })
})

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  await deleteUserSupplement(db, user, (await params).id)
  return json({ ok: true })
})
