import { confirmAnalysis, confirmSchema } from '@/modules/ai/service'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const POST = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const entries = await confirmAnalysis(db, user, (await params).id, await body(req, confirmSchema))
  return json({ entries }, { status: 201 })
})
