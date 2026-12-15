import { userSupplementSchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  return json(await ops['supplements.get'](c, await params))
})

export const PUT = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  const { id } = await params
  return json(await ops['supplements.update'](c, { ...(await body(req, userSupplementSchema)), id }))
})

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  return json(await ops['supplements.remove'](c, await params))
})
