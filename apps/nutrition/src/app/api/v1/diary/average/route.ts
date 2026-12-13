import { z } from 'zod'
import { averageMeal } from '@/modules/diary/average'
import { withUser } from '@/server/api'
import { HttpError, json, notFound, route } from '@/server/http'

/** "My average dinner": what this meal usually is for this person, for a day they forgot to track. */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const q = new URL(req.url).searchParams
  const date = q.get('date') ?? ''
  if (!z.iso.date().safeParse(date).success) throw new HttpError(400, 'invalid_date', 'Use YYYY-MM-DD')
  const avg = await averageMeal(db, user, q.get('meal') ?? '', date)
  if (!avg) throw notFound('meal')
  return json(avg)
})
