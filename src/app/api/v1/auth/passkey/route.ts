import { getDb } from '@/db'
import { ceremonySchema, loginVerify } from '@/modules/account/passkeys'
import { body, clientIp, json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'
import { createSession, publicUser, sessionCookie } from '@/server/session'

/** Step 2 of a passkey sign-in: the signed challenge in, a session cookie out. */
export const POST = route(async (req) => {
  limit('login', clientIp(req), LIMITS.login)
  const input = await body(req, ceremonySchema)
  const db = await getDb()
  const user = await loginVerify(db, input)
  const s = await createSession(db, user.id, req.headers.get('user-agent'))
  return json({ user: publicUser(user) }, { headers: { 'set-cookie': sessionCookie(s.token, s.expiresAt) } })
})
