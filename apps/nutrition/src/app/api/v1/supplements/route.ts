import {
  createUserSupplement,
  searchSupplements,
  supplementDto,
  supplementSearchSchema,
  userSupplementSchema
} from '@/modules/supplements/service'
import { withUser } from '@/server/api'
import { body, json, query, route } from '@/server/http'

export const GET = route(async req => {
  const { db, user } = await withUser(req)
  return json(await searchSupplements(db, user.id, query(req, supplementSearchSchema)))
})

/** Add your own product from its label. */
export const POST = route(async req => {
  const { db, user } = await withUser(req)
  const r = await createUserSupplement(db, user, await body(req, userSupplementSchema))
  return json({ supplement: supplementDto(r.supplement, r.ingredients) }, { status: 201 })
})
