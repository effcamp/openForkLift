import { getDb } from '@/db'
import { registrationMode } from '@/modules/account/service'
import { loginRequired } from '@/server/config'
import { json, route } from '@/server/http'

/**
 * What the sign-in screens need to know before anyone is signed in: does this server use sign-in
 * at all, and can a new account be made freely, with an invite code, or not at all.
 */
export const GET = route(async () => {
  const { mode, first } = await registrationMode(await getDb())
  return json({ login: loginRequired(), registration: mode, first })
})
