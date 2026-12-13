import { analysisDto, discardAnalysis, getAnalysis } from '@/modules/ai/service'
import { withUser, type Params } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  return json({ analysis: analysisDto(await getAnalysis(db, user.id, (await params).id)) })
})

/** Discard an analysis and delete its photo. */
export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  await discardAnalysis(db, user.id, (await params).id)
  return json({ ok: true })
})
