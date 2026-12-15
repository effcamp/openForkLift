import { z } from 'zod'
import { decideSchema } from '@contract/schemas'
import { ops } from '@/ops'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

// the client says which day it is where the person lives (?date=, or in the body)
const asked = (req: Request) => new URL(req.url).searchParams.get('date') ?? undefined

/** The expenditure estimate, the proposal for this week and past check-ins. */
export const GET = route(async (req) => json(await ops['checkIn.get'](await withUser(req), { date: asked(req) })))

/** Accept, edit or skip this week's proposal. */
export const POST = route(async (req) => {
  const c = await withUser(req)
  const input = await body(req, decideSchema.extend({ date: z.iso.date().optional() }))
  return json(await ops['checkIn.decide'](c, { ...input, date: asked(req) ?? input.date }), { status: 201 })
})
