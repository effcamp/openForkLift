import { exportUserData } from '@/modules/account/service'
import { CSV_KINDS, exportCsv, type CsvKind } from '@/modules/account/csv'
import { withUser } from '@/server/api'
import { HttpError, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

export const GET = route(async req => {
  const { db, user } = await withUser(req)
  limit('export', user.id, LIMITS.export)
  const day = new Date().toISOString().slice(0, 10)
  const q = new URL(req.url).searchParams
  if (q.get('format') === 'csv') {
    const kind = q.get('kind') ?? 'diary'
    if (!CSV_KINDS.includes(kind as CsvKind))
      throw new HttpError(400, 'bad_kind', `kind must be one of ${CSV_KINDS.join(', ')}`)
    const csv = await exportCsv(db, user, kind as CsvKind)
    return new Response('\uFEFF' + csv, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="forklift-food-${kind}-${day}.csv"`,
        'cache-control': 'no-store'
      }
    })
  }
  const data = await exportUserData(db, user)
  const name = `forklift-food-${day}.json`
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="${name}"`,
      'cache-control': 'no-store'
    }
  })
})
