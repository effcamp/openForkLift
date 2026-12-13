import { undoImport } from '@/modules/imports/service'
import { withUser, type Params } from '@/server/api'
import { json, route } from '@/server/http'

/** Undo: removes what this import added. */
export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  return json(await undoImport(db, user.id, (await params).id))
})
