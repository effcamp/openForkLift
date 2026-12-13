import { z } from 'zod'
import { checkInState, decideCheckIn, decideSchema } from '@/modules/checkin/service'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'
import { clientToday } from '@/server/today'

// the client says which day it is where the person lives; within a day of the server's date
const day = (req: Request, fallback?: string) => clientToday(new URL(req.url).searchParams.get('date') ?? fallback)

/** The expenditure estimate, the proposal for this week and past check-ins. */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req, 'summary:read')
  return json(await checkInState(db, user, day(req)))
})

/** Accept, edit or skip this week's proposal. */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  const input = await body(req, decideSchema.extend({ date: z.iso.date().optional() }))
  return json({ checkIn: await decideCheckIn(db, user, day(req, input.date), input) }, { status: 201 })
})
