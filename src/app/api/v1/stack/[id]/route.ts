import { removeFromStack, stackUpdateSchema, updateStack } from '@/modules/supplements/service'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const PATCH = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  return json({ item: await updateStack(db, user, (await params).id, await body(req, stackUpdateSchema)) })
})

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  await removeFromStack(db, user, (await params).id)
  return json({ ok: true })
})
