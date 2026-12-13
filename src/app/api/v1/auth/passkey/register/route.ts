import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { users } from '@/db/schema'
import { ceremonySchema, signupVerify, storePasskey } from '@/modules/account/passkeys'
import { createAccount } from '@/modules/account/service'
import { body, json, route } from '@/server/http'
import { createSession, publicUser, sessionCookie, setupCookie } from '@/server/session'

/** Step 2 of a passkey sign-up: the new passkey in, a new account without a password out. */
export const POST = route(async (req) => {
  const input = await body(req, ceremonySchema)
  const db = await getDb()
  const { pending, cred } = await signupVerify(input)
  const user = await createAccount(db, { id: pending.userId, email: pending.email, displayName: pending.displayName, locale: pending.locale, invite: pending.invite, passwordHash: null })
  try {
    await storePasskey(db, user.id, cred)
  } catch (e) {
    // an account nobody can sign in to is worse than none: undo it
    await db.delete(users).where(eq(users.id, user.id))
    throw e
  }
  const s = await createSession(db, user.id, req.headers.get('user-agent'))
  return json(
    { user: publicUser(user) },
    { status: 201, headers: [['set-cookie', sessionCookie(s.token, s.expiresAt)], ['set-cookie', setupCookie(true)]] },
  )
})
