import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route(async (req) => json(await ops['favourites.list'](await withUser(req))))
