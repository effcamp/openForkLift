import { markDuplicateSchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

/** Moderator confirms (or clears) that a record duplicates another. */
export const POST = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  const { id } = await params
  return json(await ops['foods.markDuplicate'](c, { ...(await body(req, markDuplicateSchema)), id }))
})
