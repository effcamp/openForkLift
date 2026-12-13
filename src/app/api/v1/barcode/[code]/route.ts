import { z } from 'zod'
import { foodDto, lookupBarcode } from '@/modules/foods/service'
import { withUser, type Params } from '@/server/api'
import { json, limit, query, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

const q = z.object({ format: z.enum(['ean_13', 'ean_8', 'upc_a', 'upc_e', 'unknown']).optional() })

export const GET = route<Params<{ code: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const { code } = await params
  const { format } = query(req, q)
  limit('barcode', user.id, LIMITS.externalLookup)
  const r = await lookupBarcode(db, user.id, code, format)
  switch (r.status) {
    case 'found':
      return json({ status: 'found', origin: r.origin, provider: r.provider ?? null, food: foodDto(r.food) })
    case 'found_transient':
      return json({ status: 'found_transient', provider: r.provider, food: { id: null, ...r.food } })
    case 'not_found':
      return json({ status: 'not_found', barcode: r.barcode, providerErrors: r.providerErrors }, { status: 404 })
    default:
      return json({ status: 'invalid' }, { status: 400 })
  }
})
