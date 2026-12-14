import { eq } from 'drizzle-orm'
import { users } from '@/db/schema'
import { history, parseRange } from '@/modules/analytics/service'
import { syncIfStale } from '@/modules/integration/opengym'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route(async req => {
  const { db, user } = await withUser(req)
  const { from, to } = parseRange(new URL(req.url).searchParams)
  // linked openGym weigh-ins (and its weight goal) are refreshed when the charts are opened,
  // at most every few hours; the goal is read back afterwards so the chart shows the synced one
  await syncIfStale(db, user.id)
  const [fresh] = await db.select({ settings: users.settings }).from(users).where(eq(users.id, user.id))
  const s = fresh?.settings ?? user.settings
  return json({
    ...(await history(db, user, from, to)),
    weightGoal: s.targetWeightKg ? { kg: s.targetWeightKg, source: s.targetWeightSource ?? 'manual' } : null
  })
})
