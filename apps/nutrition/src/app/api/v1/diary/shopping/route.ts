import { daysInput } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { json, query, route } from '@/server/http'

/** A shopping list from planned days: every food of the range added up by weight or volume. */
export const GET = route(async (req) => json(await ops['diary.shopping'](await withUser(req), query(req, daysInput))))
