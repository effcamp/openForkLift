import { duplicateEntrySchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser, type Params } from '@/server/api'
import { body, route } from '@/server/http'
import { once } from '@/server/idempotency'

export const POST = route<Params<{ id: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  const { id } = await params
  return once(req, c.db, c.user.id, async () => ops['diary.duplicate'](c, { ...(await body(req, duplicateEntrySchema)), id }))
})
