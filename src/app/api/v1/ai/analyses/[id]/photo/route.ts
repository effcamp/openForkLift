import { readFile } from 'node:fs/promises'
import { getAnalysis } from '@/modules/ai/service'
import { withUser, type Params } from '@/server/api'
import { notFound, route } from '@/server/http'

/** A retained meal photo, to its owner only. */
export const GET = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const a = await getAnalysis(db, user.id, (await params).id)
  if (!a.imagePath) throw notFound('photo')
  const data = await readFile(a.imagePath).catch(() => null)
  if (!data) throw notFound('photo')
  return new Response(new Uint8Array(data), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, no-store' } })
})
