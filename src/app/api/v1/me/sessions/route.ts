import { and, eq, ne } from 'drizzle-orm'
import { sessions } from '@/db/schema'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user, auth } = await withUser(req)
  const rows = await db.select().from(sessions).where(eq(sessions.userId, user.id))
  return json({
    sessions: rows.map((s) => ({ current: s.id === auth.sessionId, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, userAgent: s.userAgent })),
  })
})

/** Sign out every other device. */
export const DELETE = route(async (req) => {
  const { db, user, auth } = await withUser(req)
  await db.delete(sessions).where(and(eq(sessions.userId, user.id), ne(sessions.id, auth.sessionId ?? '')))
  return json({ ok: true })
})
