import { addOptions } from '@/modules/account/passkeys'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  return json(await addOptions(db, user))
})
