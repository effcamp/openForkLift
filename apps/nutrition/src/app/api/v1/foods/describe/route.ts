import { describeInput } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

/** "2 eggs, a banana and 200 g skyr" -> foods with amounts, for the person to confirm. Nothing saved. */
export const POST = route(async (req) => {
  const c = await withUser(req)
  return json(await ops['foods.describe'](c, await body(req, describeInput)))
})
