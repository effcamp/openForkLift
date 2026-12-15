import { barcodeFormatSchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser, type Params } from '@/server/api'
import { json, query, route } from '@/server/http'

const STATUS = { found: 200, found_transient: 200, not_found: 404, invalid: 400 }

export const GET = route<Params<{ code: string }>>(async (req, { params }) => {
  const c = await withUser(req)
  const { code } = await params
  const r = await ops['foods.barcode'](c, { code, format: query(req, barcodeFormatSchema).format })
  return json(r, { status: STATUS[r.status] })
})
