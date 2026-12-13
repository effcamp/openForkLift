import { z } from 'zod'
import { revokeInvite } from '@/modules/account/invites'
import { withAdmin, type Params } from '@/server/api'
import { json, notFound, route } from '@/server/http'

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db } = await withAdmin(req)
  const { id } = await params
  if (!z.uuid().safeParse(id).success) throw notFound('invite')
  await revokeInvite(db, id)
  return json({ ok: true })
})
