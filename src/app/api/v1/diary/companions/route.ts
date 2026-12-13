import { z } from 'zod'
import { companions } from '@/modules/diary/companions'
import { withUser } from '@/server/api'
import { HttpError, json, route } from '@/server/http'

/** Per meal of that day: foods you usually have with what is already in it. */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const date = new URL(req.url).searchParams.get('date') ?? ''
  if (!z.iso.date().safeParse(date).success) throw new HttpError(400, 'invalid_date', 'Use YYYY-MM-DD')
  return json({ meals: await companions(db, user.id, date) })
})
