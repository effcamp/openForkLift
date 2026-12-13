import { z } from 'zod'
import { noteSchema, setNote } from '@/modules/diary/service'
import { withUser, type Params } from '@/server/api'
import { HttpError, body, json, route } from '@/server/http'

/** The day's note; an empty text removes it. */
export const PUT = route<Params<{ date: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const { date } = await params
  if (!z.iso.date().safeParse(date).success) throw new HttpError(400, 'invalid_date', 'Use YYYY-MM-DD')
  return json({ note: await setNote(db, user.id, date, (await body(req, noteSchema)).text) })
})
