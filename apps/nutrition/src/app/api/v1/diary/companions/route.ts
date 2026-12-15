import { z } from 'zod'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { HttpError, json, route } from '@/server/http'

/** Per meal of that day: foods you usually have with what is already in it. */
export const GET = route(async (req) => {
  const c = await withUser(req)
  const date = new URL(req.url).searchParams.get('date') ?? ''
  if (!z.iso.date().safeParse(date).success) throw new HttpError(400, 'invalid_date', 'Use YYYY-MM-DD')
  return json(await ops['diary.companions'](c, { date }))
})
