// The heart rate over a workout (issue #603, docs/HEALTH_DATA.md "Heart rate zones"). Straight from this phone's health
// store where the app may read it: that is there before anything is sent, and without a connection. Else from the
// server, whose last answers stay on this phone.
import { useQuery } from '@tanstack/react-query'
import { heartLine, LINE_MOST_MS, lineStep, stepsOf, workoutTimes } from '@forklift/core/heart-zones'
import type { Workout } from '@forklift/core/model'
import { DAY_MS } from '@forklift/core/time'
import { useStore } from '../store/useStore.ts'
import { keepLine, keptLine, useHeartRead, type HeartOver } from './heart-kept.ts'
import { cleanSamples, type HrSample } from './heart-rate.ts'
import { loadHealth, plugin } from './health-sync.ts'
import { loadUpload, uploadOn } from './health-upload.ts'
import { CALL, fromKept, here } from './heart-zones.ts'
import { MOBILE } from './mobile.ts'
import { trpc } from './query.ts'
import { trpcClient } from './trpc.ts'

export interface Stretch {
  from: number
  to: number
}
/** The stretch of a workout to draw, or null when it does not say when it was. */
export function stretchOf(w: Pick<Workout, 'start' | 'end'>): Stretch | null {
  const times = workoutTimes(w)
  return times && times.end - times.start <= LINE_MOST_MS ? { from: times.start, to: times.end } : null
}

/** One app's readings, the one with the most of them: two watches are never mixed. */
async function readPhone(
  { from, to }: Stretch,
  user: { id: string } | null
): Promise<{ app: string; samples: HrSample[] } | null> {
  // Asked only where one of the two is switched on, and sending is on for one account alone.
  const [file, upload] = await Promise.all([loadHealth(), loadUpload()])
  const p = file.readHr || uploadOn(upload, user) ? await plugin() : null
  if (!p) return null
  const read = async (origin?: string) => {
    const got = await p.HC.readHeartRate(origin === undefined ? { from, to } : { from, to, origin })
    const apps = Array.isArray(got?.origins) ? got.origins.filter(o => typeof o === 'string') : []
    return { apps, samples: cleanSamples(got?.samples).filter(([t]) => t >= from && t < to) }
  }
  const all = await read()
  let best = { app: all.apps[0] ?? '', samples: all.samples }
  if (all.apps.length > 1) {
    best = { app: '', samples: [] }
    for (const app of all.apps) {
      const { samples } = await read(app)
      if (samples.length > best.samples.length) best = { app, samples }
    }
  }
  return best.samples.length ? best : null
}
async function phoneLine(s: Stretch, user: { id: string } | null): Promise<HeartOver | null> {
  if (!MOBILE) return null
  try {
    const got = await readPhone(s, user)
    const step = lineStep(s.to - s.from)
    const line = got && { app: got.app, ...heartLine(step, stepsOf(got.samples, step)) }
    // One reading that came late is no line, and the server may have them all.
    return line && line.at.length > 1 ? line : null
  } catch {
    // The permission taken back, or a phone without Health Connect: the server may have it.
    return null
  }
}

// Later readings of a workout come within a day or two.
const staleAfter = ({ to }: Stretch) => (Date.now() - to > 3 * DAY_MS ? 6 * 3_600_000 : 60_000)

export function useHeartLine(s: Stretch | null) {
  const account = useStore(st => st.user)
  const user = account?.id ?? ''
  const read = useHeartRead()
  const input = s ?? { from: 0, to: 1 }
  const key = `${input.from}-${input.to}`
  return useQuery({
    queryKey: trpc.health.heartLine.queryKey(input),
    queryFn: async (): Promise<HeartOver | null> => {
      const own = await phoneLine(input, account)
      if (own || !user) return own
      const data = await trpcClient.health.heartLine.query(input, CALL)
      // An empty one takes the place of what was there, and is not worth keeping by itself.
      if (here(user) && (data.at.length || keptLine(user, key))) keepLine(user, key, data)
      return data
    },
    enabled: read && !!s && (MOBILE || !!user),
    staleTime: () => staleAfter(input),
    ...fromKept(keptLine(user, key))
  })
}
