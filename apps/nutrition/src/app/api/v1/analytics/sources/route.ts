import { nutrientSourcesInput } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { HttpError, json, route } from '@/server/http'
import { clientToday } from '@/server/today'

const query = nutrientSourcesInput.partial({ date: true })

/** Foods rich in one vitamin or mineral: from your own diary first, then the catalogue. */
export const GET = route(async (req) => {
  const c = await withUser(req)
  const q = query.safeParse(Object.fromEntries(new URL(req.url).searchParams))
  if (!q.success) throw new HttpError(400, 'invalid_query', q.error.issues[0]?.message ?? 'Invalid query')
  return json(await ops['analytics.sources'](c, { ...q.data, date: q.data.date ?? clientToday(null) }))
})
