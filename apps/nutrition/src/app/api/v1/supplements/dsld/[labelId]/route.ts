import { ops } from '@/ops'
import { withUser, type Params } from '@/server/api'
import { json, route } from '@/server/http'

/** Import one DSLD label into the shared catalogue (public-domain data). */
export const POST = route<Params<{ labelId: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  return json(await ops['supplements.importDsld'](c, await params), { status: 201 })
})
