import { removePasskey, renamePasskey, renameSchema } from '@/modules/account/passkeys'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const PATCH = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  await renamePasskey(db, user, (await params).id, (await body(req, renameSchema)).name)
  return json({ ok: true })
})

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  await removePasskey(db, user, (await params).id)
  return json({ ok: true })
})
