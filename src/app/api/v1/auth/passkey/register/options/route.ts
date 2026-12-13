import { getDb } from '@/db'
import { passkeySignupSchema, signupOptions } from '@/modules/account/passkeys'
import { body, clientIp, json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

/** Step 1 of a passkey sign-up: name and email checked, a challenge to create the passkey with. */
export const POST = route(async (req) => {
  limit('register', clientIp(req), LIMITS.register)
  const input = await body(req, passkeySignupSchema)
  return json(await signupOptions(await getDb(), input))
})
