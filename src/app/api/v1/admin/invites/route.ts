import { createInvite, inviteSchema, listInvites } from '@/modules/account/invites'
import { withAdmin } from '@/server/api'
import { config } from '@/server/config'
import { body, json, route } from '@/server/http'

/** Open and used invites. The codes themselves are not stored, so they are not here. */
export const GET = route(async (req) => {
  const { db } = await withAdmin(req)
  return json({ items: await listInvites(db), registrationOpen: config().REGISTRATION_OPEN })
})

/** A new invite code. The answer is the only place it ever appears in plain text. */
export const POST = route(async (req) => {
  const { db, user } = await withAdmin(req)
  const invite = await createInvite(db, user.id, await body(req, inviteSchema))
  const link = `${config().APP_URL.replace(/\/+$/, '')}/register?invite=${encodeURIComponent(invite.code)}`
  return json({ ...invite, link }, { status: 201 })
})
