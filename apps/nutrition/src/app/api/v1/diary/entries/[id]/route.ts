import { deleteEntry, entryDto, updateEntry, updateEntrySchema } from '@/modules/diary/service'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const PATCH = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const { id } = await params
  return json({ entry: entryDto(await updateEntry(db, user, id, await body(req, updateEntrySchema))) })
})

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const { id } = await params
  await deleteEntry(db, user.id, id)
  return json({ ok: true })
})
