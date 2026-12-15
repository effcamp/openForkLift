import { contributionSchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  return json(await ops['foods.get'](c, await params))
})

/** Change a product you added (an admin may change any added product). */
export const PUT = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  const { id } = await params
  return json(await ops['foods.update'](c, { ...(await body(req, contributionSchema)), id }))
})

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  return json(await ops['foods.remove'](c, await params))
})
