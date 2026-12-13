import { supplementByBarcode, supplementDto } from '@/modules/supplements/service'
import { withUser, type Params } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route<Params<{ code: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const r = await supplementByBarcode(db, user.id, (await params).code)
  if (!r) return json({ status: 'not_found' }, { status: 404 })
  return json({ status: 'found', supplement: supplementDto(r.supplement, r.ingredients) })
})
