import { z } from 'zod'
import { foodDto, markDuplicate } from '@/modules/foods/service'
import { withAdmin, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

/** Moderator confirms (or clears) that a record duplicates another. */
export const POST = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db } = await withAdmin(req)
  const { id } = await params
  const { duplicateOf } = await body(req, z.object({ duplicateOf: z.uuid().nullable() }))
  return json({ food: foodDto(await markDuplicate(db, id, duplicateOf)) })
})
