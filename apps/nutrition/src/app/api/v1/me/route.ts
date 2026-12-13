import { deleteAccount, updateMe, updateMeSchema } from '@/modules/account/service'
import { ceremonySchema, loginVerify } from '@/modules/account/passkeys'
import { withUser } from '@/server/api'
import { config } from '@/server/config'
import { body, json, route } from '@/server/http'
import { clearSessionCookie, publicUser, setupCookie } from '@/server/session'
import { z } from 'zod'

export const GET = route(async (req) => {
  const { user } = await withUser(req)
  return json({ user: publicUser(user) })
})

export const PATCH = route(async (req) => {
  const { db, user } = await withUser(req)
  const input = await body(req, updateMeSchema)
  const updated = publicUser(await updateMe(db, user, input))
  // the survey is done (or skipped): stop the proxy from sending this browser to /welcome
  return json({ user: updated }, input.settings?.onboarded === true ? { headers: { 'set-cookie': setupCookie(false) } } : {})
})

export const DELETE = route(async (req) => {
  const { db, user } = await withUser(req)
  const input = await body(req, z.object({ password: z.string().max(256).default(''), passkey: ceremonySchema.optional() }))
  const owner = input.passkey ? (await loginVerify(db, input.passkey)).id : undefined
  await deleteAccount(db, user, input.password, config().UPLOAD_DIR, owner)
  return json({ ok: true }, { headers: { 'set-cookie': clearSessionCookie() } })
})
