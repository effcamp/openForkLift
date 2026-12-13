import { getDb } from '@/db'
import { login, loginSchema } from '@/modules/account/service'
import { body, clientIp, json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'
import { createSession, publicUser, sessionCookie } from '@/server/session'

export const POST = route(async (req) => {
  const input = await body(req, loginSchema)
  // keyed on IP and on the account, so one attacker cannot lock out a user from elsewhere for long
  limit('login', clientIp(req), LIMITS.login)
  limit('login-account', input.email, { max: LIMITS.login.max * 2, windowMs: LIMITS.login.windowMs })
  const db = await getDb()
  const user = await login(db, input)
  const s = await createSession(db, user.id, req.headers.get('user-agent'))
  return json({ user: publicUser(user) }, { headers: { 'set-cookie': sessionCookie(s.token, s.expiresAt) } })
})
