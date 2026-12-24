// The heart rate from the server for the card in Stats and its pages (issue #603, docs/HEALTH_DATA.md): what is asked,
// and the words for it. What a zone is and how a minute counts is core/heart-zones.ts, which the server counts with too.
import { useMemo } from 'react'
import { useQueries, useQuery, type UseQueryOptions } from '@tanstack/react-query'
import { fmtDate, fmtNum, MONTHS_LONG } from '@forklift/core/format'
import {
  heartPeriods,
  noMinutes,
  zonesFor,
  type HeartPart,
  type HeartPeriod,
  type HeartZone,
  type PeriodKind,
  type Three,
  type ZoneLimits,
  type ZonesFound
} from '@forklift/core/heart-zones'
import { weekStartOf } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { addDays, addMonths, clockOf } from '@forklift/core/time'
import { useStore } from '../store/useStore.ts'
import { userQuery } from './food-queries.ts'
import {
  keepAbout,
  keepGraph,
  keepMonth,
  keptAbout,
  keptGraph,
  keptMonth,
  type HeartAbout,
  type HeartDayGraph,
  type HeartDays,
  type Kept
} from './heart-kept.ts'
import { queryClient, trpc } from './query.ts'
import { trpcClient, type AppRouterInputs } from './trpc.ts'
import { useToday } from './today.ts'

const heart = trpc.health
// A month is a second or two of the server's time, more on a small one.
const CALL = { context: { alone: true, timeout: 60_000 } }
const MINUTE = 60_000
/** Months that are over hardly change: a late upload, an old workout edited. */
const OLD_STALE = 6 * 60 * MINUTE

/** How much of today has passed. */
const minutesToday = (): number => {
  const [h = 0, m = 0] = clockOf(Date.now()).split(':').map(Number)
  return h * 60 + m
}
/** The same of any day, by its own midnights. */
export const minutesPassed = ({ start, end }: { start: number; end: number }): number =>
  (Math.min(end, Math.max(start, Date.now())) - start) / MINUTE

/** Starts from the copy on this phone, however old: it is asked again, and stays when nothing answers. */
const from = <T>(kept: Kept<T> | undefined) => ({ initialData: kept?.data, initialDataUpdatedAt: kept?.at })

const aboutQuery = (user: string): UseQueryOptions<HeartAbout> => ({
  queryKey: heart.heart.queryKey(),
  queryFn: async () => {
    const data = await trpcClient.health.heart.query(undefined, CALL)
    keepAbout(user, data)
    return data
  },
  staleTime: MINUTE,
  ...from(keptAbout(user))
})
const monthQuery = (user: string, limits: ZoneLimits, month: string, today: string): UseQueryOptions<HeartDays> => {
  const input: AppRouterInputs['health']['heartDays'] = {
    from: month + '-01',
    to: addDays(addMonths(month + '-01', 1), -1),
    limits
  }
  return {
    queryKey: heart.heartDays.queryKey(input),
    queryFn: async () => {
      const data = await trpcClient.health.heartDays.query(input, CALL)
      keepMonth(user, limits, month, data)
      return data
    },
    staleTime: input.to < addDays(today, -3) ? OLD_STALE : MINUTE,
    ...from(keptMonth(user, limits, month))
  }
}
const dayQuery = (user: string, date: string): UseQueryOptions<HeartDayGraph> => ({
  queryKey: heart.heartDay.queryKey({ date }),
  queryFn: async () => {
    const data = await trpcClient.health.heartDay.query({ date }, CALL)
    keepGraph(user, date, data)
    return data
  },
  staleTime: MINUTE,
  ...from(keptGraph(user, date))
})

/** Asks again for everything that is on screen, after an error. */
export const askHeartAgain = () => void queryClient.refetchQueries({ queryKey: heart.pathKey(), type: 'active' })

/** The limits that count here and what they come from, and whether there is any heart rate on the server. */
export function useHeartZones(on = true) {
  const user = useStore(s => s.user)
  const setting = useStore(s => s.S.heartZones)
  const own = useStore(s => s.S.birthYear)
  const year = Number(useToday().slice(0, 4))
  const about = useQuery({ ...aboutQuery(user?.id ?? ''), enabled: on && !!user })
  // The food setup knows the year of birth of somebody who never told the rest of the app.
  const ask = on && !!user && !(Number(own) > 0) && !!about.data?.first
  const food = useQuery({ ...userQuery(), enabled: ask }).data?.settings.profile
  const birthYear = Number(own) > 0 ? Number(own) : (food?.birthYear ?? null)
  const resting = about.data?.resting ?? null
  const zones: ZonesFound = useMemo(
    () => zonesFor(setting, { birthYear, year, resting }),
    [setting, birthYear, year, resting]
  )
  return { signedIn: !!user, about, birthYear, zones }
}

/** A week or month, or the place of one: `unread` while a month it lies in is not here, since the rest of its days are
    no sum. */
export type ShownPeriod = HeartPeriod & { unread: boolean }

/** The last weeks or months, each the sum of its days. */
export function useHeartPeriods(limits: ZoneLimits | null, first: string | null, kind: PeriodKind, count: number) {
  const user = useStore(s => s.user?.id ?? '')
  const weekStart = useStore(s => weekStartOf(s.S))
  const today = useToday()
  const opts = { today, weekStart, count, soFar: 0 }
  const begin = heartPeriods([], kind, opts)[0]?.from ?? today
  const since = first && first > begin ? first : begin
  const months: string[] = []
  // The newest first: it is what is looked at.
  for (let m = today.slice(0, 7); m >= since.slice(0, 7); m = addMonths(m + '-01', -1).slice(0, 7)) months.push(m)
  const asked = useQueries({
    queries: limits && first && user ? months.map(m => monthQuery(user, limits, m, today)) : []
  })
  const days = asked.flatMap(q => q.data ?? [])
  const missing = months.filter((_, i) => !asked[i]?.data)
  const shown = (p: HeartPeriod): ShownPeriod =>
    missing.some(m => m >= p.from.slice(0, 7) && m <= p.to.slice(0, 7))
      ? { ...p, days: [], minutes: noMinutes(), measured: 0, unread: true }
      : { ...p, unread: false }
  const old = asked.find(q => q.isError && q.data)
  return {
    // A period from before there was anything is not one without heart rate.
    periods: heartPeriods(days, kind, { ...opts, soFar: minutesToday() })
      .filter(p => !first || p.to >= first)
      .map(shown),
    /** Months still on their way for the first time. */
    waiting: asked.filter(q => q.isPending).length,
    /** Why there are places without anything, when it is not that they are on their way. */
    error: asked.find(q => q.isError && !q.data)?.error ?? null,
    /** When what is shown was read, if the server did not answer this time. */
    from: old ? old.dataUpdatedAt : null
  }
}

export function useHeartGraph(date: string) {
  const user = useStore(s => s.user?.id ?? '')
  return useQuery({ ...dayQuery(user, date), enabled: !!user })
}

/* ------------------------------------------------------------------------------------ words ---- */

export const partName = (part: HeartPart): string =>
  part === 'lifting' ? t('Lifting') : part === 'activity' ? t('Other activities') : t('Rest of the day')
export const zoneName = (zone: HeartZone): string =>
  zone === 'moderate' ? t('Moderate') : zone === 'vigorous' ? t('Vigorous') : t('Peak')
export const zoneColor = (zone: HeartZone): string => `var(--zone-${zone})`

/** "45 min", "3 h", "3 h 20 min", which stays on one line. */
export function minutesText(min: number): string {
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  const said = !h ? t('{0} min', m) : m ? t('{0} h {1} min', fmtNum(h), m) : t('{0} h', fmtNum(h))
  return said.replaceAll(' ', '\u00a0')
}
/** "Moderate 40 min · Vigorous 12 min", what is there. */
export const zonesText = (three: Three): string =>
  (['moderate', 'vigorous', 'peak'] as const)
    .flatMap((z, i) => (three[i] ? [`${zoneName(z)}\u00a0${minutesText(three[i])}`] : []))
    .join(' · ')

export function periodName(p: HeartPeriod, kind: PeriodKind, today: string): string {
  const now = p.to >= today
  if (kind === 'month')
    return now ? t('This month') : `${MONTHS_LONG[Number(p.from.slice(5, 7)) - 1]} ${p.from.slice(0, 4)}`
  return now ? t('This week') : t('{0} to {1}', fmtDate(p.from), fmtDate(p.to))
}
/** How much of the time there are readings for. */
export const measuredIn = (p: ShownPeriod): string =>
  p.unread ? t('Not read yet') : measuredText(p.measured, p.possible)
export function measuredText(measured: number, possible: number): string {
  if (!measured) return t('Nothing measured')
  const share = Math.min(100, Math.round((measured / Math.max(1, possible)) * 100))
  return t('Measured {0} % of the time', Math.max(1, share))
}
export const limitsText = (l: ZoneLimits): string => l.join(' · ')
