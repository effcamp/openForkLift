import { stackUpdateSchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const PATCH = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  const { id } = await params
  return json(await ops['stack.update'](c, { ...(await body(req, stackUpdateSchema)), id }))
})

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  return json(await ops['stack.remove'](c, await params))
})
