import { z } from 'zod'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { HttpError, json, route } from '@/server/http'
import { clientToday } from '@/server/today'

/** The foods you log most often (?meal= for one meal), counted up to the client's own ?today=. */
export const GET = route(async (req) => {
  const c = await withUser(req)
  const q = new URL(req.url).searchParams
  const today = q.get('today') ?? clientToday(null)
  if (!z.iso.date().safeParse(today).success) throw new HttpError(400, 'invalid_date', 'Use YYYY-MM-DD')
  const meal = q.get('meal') || undefined
  if (meal && !/^[a-z0-9_-]{1,32}$/.test(meal)) throw new HttpError(400, 'invalid_meal', 'Unknown meal')
  return json(await ops['foods.frequent'](c, { today, meal }))
})
