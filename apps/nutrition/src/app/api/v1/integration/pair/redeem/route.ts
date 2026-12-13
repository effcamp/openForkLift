import { redeemPairCode, redeemSchema } from '@/modules/integration/service'
import { getDb } from '@/db'
import { body, clientIp, corsPreflight, corsRoute, json, limit } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

/**
 * openGym trades the code from Settings → Connected apps for a summary:read token. Public (the
 * code is the credential), rate limited per address like a sign-in, callable from openGym's web
 * origin (INTEGRATION_ORIGINS).
 */
export const POST = corsRoute(async (req) => {
  limit('pairRedeem', clientIp(req), LIMITS.pairRedeem)
  const input = await body(req, redeemSchema)
  return json(await redeemPairCode(await getDb(), input))
})

export const OPTIONS = corsPreflight
