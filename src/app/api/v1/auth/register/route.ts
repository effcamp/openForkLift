import { getDb } from '@/db'
import { register, registerSchema } from '@/modules/account/service'
import { body, clientIp, json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'
import { createSession, publicUser, sessionCookie, setupCookie } from '@/server/session'

export const POST = route(async (req) => {
  limit('register', clientIp(req), LIMITS.register)
  const input = await body(req, registerSchema)
  const db = await getDb()
  const user = await register(db, input)
  const s = await createSession(db, user.id, req.headers.get('user-agent'))
  return json({ user: publicUser(user) }, {
    status: 201,
    headers: [
      ['set-cookie', sessionCookie(s.token, s.expiresAt)],
      ['set-cookie', setupCookie(true)],
    ],
  })
})
