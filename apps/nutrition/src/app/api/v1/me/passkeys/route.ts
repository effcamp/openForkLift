import { addPasskey, addPasskeySchema, listPasskeys } from '@/modules/account/passkeys'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ items: await listPasskeys(db, user), hasPassword: !!user.passwordHash })
})

/** Another passkey for this account (a second phone, a laptop, a security key). */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ passkey: await addPasskey(db, user, await body(req, addPasskeySchema)) }, { status: 201 })
})
