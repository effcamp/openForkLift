import { z } from 'zod'
import { getDay } from '@/modules/diary/service'
import { withUser, type Params } from '@/server/api'
import { HttpError, json, route } from '@/server/http'

export const GET = route<Params<{ date: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const { date } = await params
  if (!z.iso.date().safeParse(date).success) throw new HttpError(400, 'invalid_date', 'Use YYYY-MM-DD')
  return json(await getDay(db, user, date))
})
