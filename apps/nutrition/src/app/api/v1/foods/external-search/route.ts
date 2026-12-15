import { externalSearchInput } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

/** Search a live provider on explicit request (a button, never per keystroke). */
export const POST = route(async (req) => {
  const c = await withUser(req)
  return json(await ops['foods.external'](c, await body(req, externalSearchInput)))
})
