import { discover } from '@/modules/integration/opengym'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

export const POST = route(async (req) => {
  await withUser(req)
  return json({ found: await discover() })
})
