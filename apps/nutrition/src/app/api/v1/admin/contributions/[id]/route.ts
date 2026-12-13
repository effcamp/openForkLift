import { z } from 'zod'
import { foodDto, reviewContribution } from '@/modules/foods/service'
import { withAdmin, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const POST = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db } = await withAdmin(req)
  const { id } = await params
  const input = await body(req, z.object({ decision: z.enum(['approve', 'reject']), note: z.string().max(500).nullish() }))
  return json({ food: foodDto(await reviewContribution(db, id, input.decision, input.note ?? null)) })
})
