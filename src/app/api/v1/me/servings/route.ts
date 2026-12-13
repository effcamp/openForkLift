import { addMyServing, listMyServings, userServingSchema } from '@/modules/foods/servings'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

/** All of this person's own portions (a short list), so the food sheet can offer them at once. */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ items: await listMyServings(db, user.id) })
})

export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ serving: await addMyServing(db, user.id, await body(req, userServingSchema)) }, { status: 201 })
})
