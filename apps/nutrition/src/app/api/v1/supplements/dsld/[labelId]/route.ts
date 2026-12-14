import { dsldLabel } from '@/modules/sources/dsld'
import { ProviderError } from '@/modules/sources/types'
import { getSupplement, supplementDto, upsertSupplements } from '@/modules/supplements/service'
import { withUser, type Params } from '@/server/api'
import { HttpError, json, limit, notFound, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

/** Import one DSLD label into the shared catalogue (public-domain data). */
export const POST = route<Params<{ labelId: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  limit('dsld-import', user.id, LIMITS.externalLookup)
  let label
  try {
    label = await dsldLabel((await params).labelId)
  } catch (e) {
    if (e instanceof ProviderError)
      throw new HttpError(e.kind === 'rate_limited' ? 429 : 502, `provider_${e.kind}`, e.message)
    throw e
  }
  if (!label) throw notFound('label')
  const [id] = await upsertSupplements(db, [label])
  const r = await getSupplement(db, user.id, id)
  return json({ supplement: supplementDto(r.supplement, r.ingredients) }, { status: 201 })
})
