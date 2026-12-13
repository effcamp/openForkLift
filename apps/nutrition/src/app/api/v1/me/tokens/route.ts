import { createToken, listTokens, SCOPES, tokenSchema } from '@/modules/integration/service'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route(async (req) => {
  // token-authenticated callers are refused by withUser (no scope given): only sessions manage tokens
  const { db, user } = await withUser(req)
  return json({ items: await listTokens(db, user.id), scopes: SCOPES })
})

/** The token is returned once and never again. */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  return json(await createToken(db, user.id, await body(req, tokenSchema)), { status: 201 })
})
