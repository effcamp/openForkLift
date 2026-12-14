import { dayTargetsResolver } from '@/modules/account/dayTargets'
import { setTargets, targetHistory, targetsOn, targetsSchema } from '@/modules/account/service'
import { withUser } from '@/server/api'
import { clientToday } from '@/server/today'
import { body, json, route } from '@/server/http'

export const GET = route(async req => {
  const { db, user } = await withUser(req)
  const history = await targetHistory(db, user.id)
  // the day asked about, which may be another than today; the plan behind training days starts on today
  const today = new URL(req.url).searchParams.get('date') ?? clientToday(null)
  const day = (await dayTargetsResolver(db, user, clientToday(today)))(targetsOn(history, today), today)
  // `current` is the target for that day (training or rest day included); `base` the one you set
  return json({
    current: day.targets,
    base: targetsOn(history, today),
    day: { training: day.training, delta: day.delta },
    history
  })
})

export const PUT = route(async req => {
  const { db, user } = await withUser(req)
  return json({ target: await setTargets(db, user.id, await body(req, targetsSchema)) })
})
