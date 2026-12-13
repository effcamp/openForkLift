import { z } from 'zod'
import { DRI_CODES } from '@/lib/nutrients/dri'
import { nutrientSources } from '@/modules/analytics/service'
import { withUser } from '@/server/api'
import { HttpError, json, route } from '@/server/http'

const query = z.object({
  nutrient: z.enum(DRI_CODES as [string, ...string[]]),
  per: z.enum(['100g', '100kcal']).default('100g'),
  date: z.iso.date().optional(),
})

/** Foods rich in one vitamin or mineral: from your own diary first, then the catalogue. */
export const GET = route(async (req) => {
  const { db, user, auth } = await withUser(req, 'summary:read')
  const q = query.safeParse(Object.fromEntries(new URL(req.url).searchParams))
  if (!q.success) throw new HttpError(400, 'invalid_query', q.error.issues[0]?.message ?? 'Invalid query')
  const r = await nutrientSources(db, user, q.data.nutrient as never, q.data.per, q.data.date ?? new Date().toISOString().slice(0, 10))
  // summary:read promises totals, not individual foods from the diary
  return json(auth.via === 'token' ? { ...r, mine: [] } : r)
})
