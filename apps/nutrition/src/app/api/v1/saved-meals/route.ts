import { createSavedMeal, listSavedMeals, savedMealSchema } from '@/modules/diary/service'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ items: await listSavedMeals(db, user.id) })
})

export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ meal: await createSavedMeal(db, user.id, await body(req, savedMealSchema)) }, { status: 201 })
})
