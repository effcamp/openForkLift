import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { sessions } from '@/db/schema'
import { json, route } from '@/server/http'
import { clearSessionCookie, readCookie, SESSION_COOKIE, sha256 } from '@/server/session'

export const POST = route(async (req) => {
  const token = readCookie(req, SESSION_COOKIE)
  if (token) {
    const db = await getDb()
    await db.delete(sessions).where(eq(sessions.id, sha256(token)))
  }
  return json({ ok: true }, { headers: { 'set-cookie': clearSessionCookie() } })
})
