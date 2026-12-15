import { updateEntrySchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const PATCH = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  const { id } = await params
  return json(await ops['diary.update'](c, { ...(await body(req, updateEntrySchema)), id }))
})

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  return json(await ops['diary.remove'](c, await params))
})
