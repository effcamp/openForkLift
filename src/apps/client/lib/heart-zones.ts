// The heart rate from the server for the card in Stats and its pages (issue #603, docs/HEALTH_DATA.md): what is asked,
// and the words for it. What a zone is and how a minute counts is core/heart-zones.ts, which the server counts with too.
import { useEffect, useMemo } from 'react'
import { useQueries, useQuery, type UseQueryOptions } from '@tanstack/react-query'
import { fmtDate, fmtNum, MONTHS_LONG } from '@forklift/core/format'
import {
  heartPeriods,
  noMinutes,
  restingLine,
  zonesFor,
  type HeartPart,
  type HeartPeriod,
  type HeartReach,
  type HeartZone,
  type PeriodKind,
  type Three,
  type ZoneLimits,
  type ZonesFound
} from '@forklift/core/heart-zones'
import { weekStartOf } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { addDays, addMonths, clockOf, dayOf } from '@forklift/core/time'
import { useStore } from '../store/useStore.ts'
import { userQuery } from './food-queries.ts'
import {
  dropMonths,
  keepAbout,
  keepBirthYear,
  keepGraph,
  keepMonth,
  keepResting,
  keptAbout,
  keptBirthYear,
  keptGraph,
  keptMonth,
  keptResting,
  useHeartRead,
  type HeartAbout,
  type HeartDayGraph,
  type HeartDays,
  type HeartResting,
  type Kept
} from './heart-kept.ts'
import { queryClient, trpc } from './query.ts'
import { trpcClient, type AppRouterInputs } from './trpc.ts'
import { useToday } from './today.ts'
import { onHealthSent } from './use-health-upload.ts'

const heart = trpc.health
// A month is a second or two of the server's time, more on a small one.
export const CALL = { context: { alone: true, timeout: 60_000 } }
const MINUTE = 60_000
/** Months that are over hardly change: a late upload, an old workout edited. */
const OLD_STALE = 6 * 60 * MINUTE

/** Up to when there can be readings: the phone last sent them then. */
const sentUntil = (about: HeartAbout | undefined): number => about?.lastUpload ?? Date.now()
/** The first day that may still get readings. */
export const openFrom = (about: HeartAbout | undefined): string => dayOf(sentUntil(about))
/** How many minutes of a day there could be readings of. */
export const minutesOf = ({ start, end }: { start: number; end: number }, about: HeartAbout | undefined): number =>
  (Math.min(end, Math.max(start, sentUntil(about))) - start) / MINUTE
function reachOf(about: HeartAbout | undefined, today: string): HeartReach {
  const [h = 0, m = 0] = clockOf(sentUntil(about)).split(':').map(Number)
  return { first: about?.first ?? today, last: openFrom(about), minutes: h * 60 + m }
}

/** Starts from the copy on this phone, however old: it is asked again, and stays when nothing answers. */
export const fromKept = <T>(kept: Kept<T> | undefined) => ({ initialData: kept?.data, initialDataUpdatedAt: kept?.at })

/** An answer that comes after a sign-out is not kept. */
export const here = (user: string) => useStore.getState().user?.id === user

/** More was sent since: earlier days while the history is on its way, later ones after a while without the app. The
    months they are in are asked again, however lately they were. */
function moreSince(user: string, was: HeartAbout, now: HeartAbout): void {
  const back = was.first && now.first && now.first < was.first ? was.first.slice(0, 7) : null
  // A watch may hand its app the last days late.
  const on =
    was.lastUpload === now.lastUpload ? null : was.lastUpload === null ? '' : addDays(dayOf(was.lastUpload), -3)
  if (back === null && on === null) return
  const old = (month: string) => (back !== null && month <= back) || (on !== null && month >= on.slice(0, 7))
  dropMonths(user, old)
  void queryClient.invalidateQueries({
    queryKey: heart.heartDays.pathKey(),
    predicate: q => old((q.queryKey[1] as { input?: { from?: string } } | undefined)?.input?.from?.slice(0, 7) ?? '')
  })
  void queryClient.invalidateQueries({ queryKey: heart.heartDay.pathKey() })
  void queryClient.invalidateQueries({ queryKey: heart.heartLine.pathKey() })
  void queryClient.invalidateQueries({ queryKey: heart.heartResting.pathKey() })
}
const aboutQuery = (user: string): UseQueryOptions<HeartAbout> => ({
  queryKey: heart.heart.queryKey(),
  queryFn: async () => {
    const was = queryClient.getQueryData(heart.heart.queryKey())
    const data = await trpcClient.health.heart.query(undefined, CALL)
    if (here(user)) {
      if (was) moreSince(user, was, data)
      keepAbout(user, data)
    }
    return data
  },
  staleTime: MINUTE,
  ...fromKept(keptAbout(user))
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
      if (here(user)) keepMonth(user, limits, month, data)
      return data
    },
    staleTime: input.to < addDays(today, -3) ? OLD_STALE : MINUTE,
    ...fromKept(keptMonth(user, limits, month))
  }
}
const dayQuery = (user: string, date: string): UseQueryOptions<HeartDayGraph> => ({
  queryKey: heart.heartDay.queryKey({ date }),
  queryFn: async () => {
    const data = await trpcClient.health.heartDay.query({ date }, CALL)
    if (here(user)) keepGraph(user, date, data)
    return data
  },
  staleTime: MINUTE,
  ...fromKept(keptGraph(user, date))
})

const restingQuery = (user: string): UseQueryOptions<HeartResting> => ({
  queryKey: heart.heartResting.queryKey(),
  queryFn: async () => {
    const data = await trpcClient.health.heartResting.query(undefined, CALL)
    if (here(user)) keepResting(user, data)
    return data
  },
  staleTime: MINUTE,
  ...fromKept(keptResting(user))
})

/** Asks again for everything that is on screen, after an error. */
export const askHeartAgain = () => void queryClient.refetchQueries({ queryKey: heart.pathKey(), type: 'active' })

/** The limits that count here and what they come from, and whether there is any heart rate on the server. */
export function useHeartZones() {
  const user = useStore(s => s.user)
  const setting = useStore(s => s.S.heartZones)
  const said = Number(useStore(s => s.S.birthYear))
  const year = Number(useToday().slice(0, 4))
  const id = user?.id ?? ''
  const read = useHeartRead()
  const about = useQuery({ ...aboutQuery(id), enabled: read && !!user })
  // What the phone has just sent.
  useEffect(() => onHealthSent(() => void queryClient.invalidateQueries({ queryKey: heart.heart.queryKey() })), [])
  // The food setup knows the year of birth of somebody who never told the rest of the app.
  const food = useQuery({ ...userQuery(), enabled: !!about.data?.first && !(said > 0) })
  const eaten = food.data?.settings.profile?.birthYear ?? null
  useEffect(() => {
    if (id && eaten !== null) keepBirthYear(id, eaten)
  }, [id, eaten])
  const birthYear = said > 0 ? said : (eaten ?? keptBirthYear(id))
  const resting = about.data?.resting ?? null
  const zones: ZonesFound = useMemo(
    () => zonesFor(setting, { birthYear, year, resting }),
    [setting, birthYear, year, resting]
  )
  /** Nothing to ask for yet: the answer may be on its way. */
  const finding = !zones.limits && birthYear === null && food.isLoading
  return { signedIn: !!user, about, birthYear, zones, finding }
}

export type ShownPeriod = HeartPeriod & {
  /** A month it lies in is not here, and the rest of its days are no sum. */
  unread: boolean
  /** The phone may still send some of it. */
  open: boolean
}

/** The last weeks or months, each the sum of its days. */
export function useHeartPeriods(
  limits: ZoneLimits | null,
  about: HeartAbout | undefined,
  kind: PeriodKind,
  count: number
) {
  const first = about?.first ?? null
  const user = useStore(s => s.user?.id ?? '')
  const weekStart = useStore(s => weekStartOf(s.S))
  const today = useToday()
  const opts = { today, weekStart, count, reach: reachOf(about, today) }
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
  const shown = (p: HeartPeriod): ShownPeriod => {
    const open = p.to >= opts.reach.last
    return missing.some(m => m >= p.from.slice(0, 7) && m <= p.to.slice(0, 7))
      ? { ...p, days: [], minutes: noMinutes(), measured: 0, unread: true, open }
      : { ...p, unread: false, open }
  }
  const old = asked.find(q => q.isError && q.data)
  return {
    // A period from before there was anything is not one without heart rate.
    periods: heartPeriods(days, kind, opts)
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
  const read = useHeartRead()
  return useQuery({ ...dayQuery(user, date), enabled: read && !!user })
}

/** The resting heart rate of every day there is one, with the line through them. */
export function useResting() {
  const user = useStore(s => s.user?.id ?? '')
  const read = useHeartRead()
  const { data, error, dataUpdatedAt } = useQuery({ ...restingQuery(user), enabled: read && !!user })
  const points = useMemo(
    () =>
      data &&
      restingLine(
        data.day.map((day, i) => ({ day, bpm: data.bpm[i] ?? 0, app: data.app[i] ?? 0 })).filter(d => d.bpm > 0)
      ),
    [data]
  )
  /** `from`: when what is shown was read, if the server did not answer this time. */
  return { points, error, from: error && data ? dataUpdatedAt : null }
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
  p.unread ? t('Not read yet') : !p.measured && p.open ? t('Nothing here yet') : measuredText(p.measured, p.possible)
export function measuredText(measured: number, possible: number): string {
  if (!measured) return t('Nothing measured')
  const share = Math.min(100, Math.round((measured / Math.max(1, possible)) * 100))
  return t('Measured {0} % of the time', Math.max(1, share))
}
export const limitsText = (l: ZoneLimits): string => l.join(' · ')
