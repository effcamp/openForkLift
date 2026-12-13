import { loginOptions } from '@/modules/account/passkeys'
import { clientIp, json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

/** Step 1 of a passkey sign-in: a challenge for any passkey of this server (no email needed). */
export const POST = route(async (req) => {
  limit('passkey-options', clientIp(req), { max: LIMITS.login.max * 3, windowMs: LIMITS.login.windowMs })
  return json(await loginOptions())
})
