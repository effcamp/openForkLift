import { updateMeSchema } from '@/modules/account/service'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route(async (req) => json(await ops['me.get'](await withUser(req))))

export const PATCH = route(async (req) => {
  const c = await withUser(req)
  return json(await ops['me.update'](c, await body(req, updateMeSchema)))
})
