import { stackSchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route(async (req) => {
  const c = await withUser(req)
  return json(await ops['stack.list'](c, { date: new URL(req.url).searchParams.get('date') ?? new Date().toISOString().slice(0, 10) }))
})

export const POST = route(async (req) => {
  const c = await withUser(req)
  return json(await ops['stack.add'](c, await body(req, stackSchema)), { status: 201 })
})
