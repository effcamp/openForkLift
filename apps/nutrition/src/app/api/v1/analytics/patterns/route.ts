import { z } from 'zod'
import { patterns } from '@/modules/analytics/service'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

/** What stands out in the last eight weeks: weekends, protein at breakfast, the weekday that goes over. */
export const GET = route(async (req) => {
  const { db, user, auth } = await withUser(req, 'summary:read')
  const d = new URL(req.url).searchParams.get('date')
  const r = await patterns(db, user, d && z.iso.date().safeParse(d).success ? d : new Date().toISOString().slice(0, 10))
  // summary:read promises totals, not individual foods: an app with a token gets no food names
  return json(auth.via === 'token' ? { ...r, patterns: r.patterns.filter((p) => p.id !== 'topFoods') } : r)
})
