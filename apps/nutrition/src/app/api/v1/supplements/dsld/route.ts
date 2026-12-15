import { searchDsldInput } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { json, query, route } from '@/server/http'

/** Search the NIH label database (explicit action, rate limited). */
export const GET = route(async (req) => json(await ops['supplements.searchDsld'](await withUser(req), query(req, searchDsldInput))))
