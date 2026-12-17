// The recovery hint on Home: the friendly reverse of the missed-workout nudge (core/nudge.ts).
// Where the nudge says "you skipped", this says what has rested and what has not, read off the
// same fatigue model the Stats muscle map shows (lib/recovery.ts fatigueOf). One hint at a time,
// never more than one line of advice, and never a "don't train":
//
//   - a session running, or today's already logged: nothing (you are on it, or done).
//   - a planned rest day: only ever calm. When the legs or the upper body are still recovering,
//     it says the rest comes at a good time; otherwise nothing.
//   - a planned day whose routines lean on a region still marked fatigued (3 or more sets for its
//     main muscles): go a bit lighter, or swap the session (the day's override sheet).
//   - a planned day that brings back a main muscle group left alone 7+ days: a nod that today's
//     plan covers it.
//   - no plan for today and none to follow (freestyle): the region still recovering, and the
//     other one as the idea for today; else the main group left alone longest, once it is 7+ days.
//
// "Fatigued" is the map's own band (above 0.5, lib/recovery-view.ts fatigueStateOf); the
// "recovering" band below it is normal training and says nothing. Only people who train get a
// hint: three workouts in the last 30 days, so a new profile is not told its back is neglected.
// The card can be put away for the day (S.recoveryHintDay) and switched off (S.recoveryHint).
import { loadOfWorkouts, loadOfRoutine } from '@forklift/core/muscles'
import { workoutAt, effectiveRoutines } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import { DAYN, fmtDate, todayISO } from '@forklift/core/format'
import { activityStimuli } from './activities.ts'
import type { Routine, State, Workout } from '@forklift/core/model'

const DAY = 86400000
export const HINT_NEGLECT_DAYS = 7
// A group counts as "your" training once it had work in this window; older is a choice.
export const HINT_HABIT_DAYS = 60
export const HINT_MIN_RECENT_WORKOUTS = 3
// Planned sets on a region's main muscles that make a session lean on it.
export const HINT_HEAVY_SETS = 3
const FATIGUED = 0.5

// The two regions the hint talks about, by their main muscles.
export type Region = 'legs' | 'upper'
export type HintGroup = 'legs' | 'back' | 'chest' | 'shoulders'
type Fatigue = Readonly<Record<string, unknown>>
/** A hint for today (recoveryHint): what kind, and what it is about. */
export interface RecoveryHint {
  kind: 'rest' | 'lighter' | 'split' | 'covered' | 'neglect'
  region?: Region
  group?: HintGroup
  day?: string | null
  days?: number | null
  routine?: string
}

export const REGIONS: Record<Region, string[]> = {
  legs: ['quadriceps', 'hamstring', 'gluteal'],
  upper: ['chest', 'lats', 'upper-back', 'front-delts', 'side-delts', 'rear-delts']
}
// The groups a "left alone" hint names, most important first on a tie.
export const GROUPS: Record<HintGroup, string[]> = {
  legs: ['quadriceps', 'hamstring', 'gluteal'],
  back: ['lats', 'upper-back'],
  chest: ['chest'],
  shoulders: ['front-delts', 'side-delts', 'rear-delts']
}

const iso = (ms: number): string => {
  const x = new Date(ms)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}
const daysBetween = (a: string, b: string): number =>
  Math.round((new Date(b + 'T12:00:00').getTime() - new Date(a + 'T12:00:00').getTime()) / DAY)

/** When each muscle last had a real set of work (one effective set or more): slug → ms. */
export function lastWorked(workouts: readonly Workout[] | null | undefined): Record<string, number> {
  const out: Record<string, number> = {}
  for (const w of workouts || []) {
    const at = workoutAt(w)
    if (!Number.isFinite(at)) continue
    const load = loadOfWorkouts([w])
    for (const [slug, v] of Object.entries(load)) if (v >= 1 && !((out[slug] ?? NaN) >= at)) out[slug] = at
  }
  return out
}

const regionFatigued = (fatigue: Fatigue | null | undefined, r: Region): boolean =>
  REGIONS[r].some(m => (Number(fatigue?.[m]) || 0) > FATIGUED)
const regionSets = (load: Fatigue | null | undefined, r: Region): number =>
  REGIONS[r].reduce((s, m) => s + (Number(load?.[m]) || 0), 0)

// When each muscle was last worked. A run or a match (lib/activities.ts) worked the muscles it
// leans on: no "legs neglected" the day after football.
function lastWorkedAll(S: State, workouts: Workout[], now: number): Record<string, number> {
  const last: Record<string, number> = lastWorked(workouts)
  for (const a of activityStimuli(S, now)) {
    for (const [m, v] of Object.entries(a.sets)) if (v >= 1 && a.timestamp > (last[m] || 0)) last[m] = a.timestamp
  }
  return last
}

// A group left alone: worked within the habit window, not for 7+ days. The longest gap first.
// A group worked in the window has a day count, so `days` is a number past the filter.
function neglectedGroups(last: Record<string, number>, now: number, today: string): Neglected[] {
  return (Object.entries(GROUPS) as [HintGroup, string[]][])
    .map(([group, slugs]) => {
      const at = Math.max(...slugs.map(m => last[m] || 0))
      return { group, at, days: (at > 0 ? daysBetween(iso(at), today) : null) as number }
    })
    .filter(g => g.at > now - HINT_HABIT_DAYS * DAY && g.days >= HINT_NEGLECT_DAYS)
    .sort((a, b) => b.days - a.days)
}
type Neglected = { group: HintGroup; at: number; days: number }

// A week plan or a queue to follow.
const hasPlan = (S: State): boolean =>
  Object.values(S.week || {}).some(v => ([] as unknown[]).concat(v || []).length) ||
  !!((S.queue as { ids?: unknown[] } | null | undefined)?.ids || []).length

// A day with routines planned: go lighter on a region still recovering that they load, else say
// which neglected group they cover.
function plannedHint(
  routines: Routine[],
  recovering: Region[],
  neglected: Neglected[],
  lastDay: (slugs: readonly string[]) => string | null
): RecoveryHint | null {
  const load = loadOfRoutine({ ex: routines.flatMap(r => r.ex || []) })
  const heavy = recovering
    .filter(r => regionSets(load, r) >= HINT_HEAVY_SETS)
    .sort((a, b) => regionSets(load, b) - regionSets(load, a))
  const top = heavy[0]
  if (top)
    return {
      kind: 'lighter',
      region: top,
      day: lastDay(REGIONS[top]),
      routine: routines.map(r => r.name).join(' + ')
    }
  const covered = neglected.find(g => GROUPS[g.group].some(m => (Number(load[m]) || 0) >= 1))
  return covered ? { kind: 'covered', group: covered.group, days: covered.days } : null
}

/**
 * The hint for today, or null. `fatigue` is fatigueOf's map for `now`; `today` the local day.
 * Returns { kind, region?, group?, day?, days?, routine? } where `kind` is one of
 *   'rest'     a planned rest day while `region` recovers (`day`: when it was worked last)
 *   'lighter'  today's plan leans on `region`, which is still recovering (`day`, `routine`)
 *   'split'    freestyle: `region` recovering, the other one is the idea (`day`)
 *   'covered'  today's plan brings back `group`, left alone `days` days
 *   'neglect'  freestyle: `group` left alone `days` days
 */
export function recoveryHint(
  S: State | null | undefined,
  { now = Date.now(), today = iso(now), fatigue = {} }: { now?: number; today?: string; fatigue?: Fatigue | null } = {}
): RecoveryHint | null {
  if (!S || S.recoveryHint === false || S.recoveryHintDay === today || S.active) return null
  const workouts = Array.isArray(S.workouts) ? S.workouts : []
  if (!hintDue(workouts, now, today)) return null
  const last = lastWorkedAll(S, workouts, now)
  const lastDay = (slugs: readonly string[]): string | null => {
    const at = Math.max(...slugs.map(m => last[m] || 0))
    return at > 0 ? iso(at) : null
  }
  const recovering = (Object.keys(REGIONS) as Region[]).filter(r => regionFatigued(fatigue, r))
  // A group left alone: worked within the habit window, not for 7+ days. The longest gap first.
  // A group worked in the window has a day count, so `days` is a number past the filter.
  const neglected = neglectedGroups(last, now, today)

  const routines = effectiveRoutines(S, today).filter(r => (r?.ex || []).length)
  const restDay = !routines.length && (hasPlan(S) || S.dayPlan?.[today] === 'rest')

  if (restDay) {
    const region = recovering[0]
    return region ? { kind: 'rest', region, day: lastDay(REGIONS[region]) } : null
  }
  if (routines.length) return plannedHint(routines, recovering, neglected, lastDay)
  return freestyleHint(recovering, neglected, lastDay)
}

// Not on a day already trained, and only with enough workouts in the last 30 days to read.
function hintDue(workouts: Workout[], now: number, today: string): boolean {
  if (workouts.some(w => w?.d === today)) return false
  const recent = workouts.filter(w => {
    const at = workoutAt(w)
    return at > now - 30 * DAY && at <= now
  })
  return recent.length >= HINT_MIN_RECENT_WORKOUTS
}

// Freestyle: nothing planned for today and no plan to follow. One region recovering says to
// train the rest; none, the group left alone longest.
function freestyleHint(
  recovering: Region[],
  neglected: Neglected[],
  lastDay: (slugs: readonly string[]) => string | null
): RecoveryHint | null {
  const [only] = recovering
  if (recovering.length === 1 && only) return { kind: 'split', region: only, day: lastDay(REGIONS[only]) }
  if (recovering.length) return null
  const first = neglected[0]
  return first ? { kind: 'neglect', group: first.group, days: first.days } : null
}

// ---- Words ---------------------------------------------------------------------------------

// "from Tuesday": the day a region was worked last, as a weekday within the week, else a date.
export function hintDay(day: string | null | undefined, today: string = todayISO()): string {
  if (!day) return ''
  const n = Math.round((new Date(today + 'T12:00:00').getTime() - new Date(day + 'T12:00:00').getTime()) / 86400000)
  if (n === 1) return t('yesterday')
  if (n > 1 && n < 7) return t(DAYN[new Date(day + 'T12:00:00').getDay()])
  return fmtDate(day)
}

const regionLine = (region: Region | undefined, day: string): string =>
  region === 'legs'
    ? t('Your legs are still recovering from {0}.', day)
    : t('Your upper body is still recovering from {0}.', day)

const groupLine = (group: HintGroup | undefined, days: number | null | undefined): string =>
  group === 'legs'
    ? t('Your legs haven’t had any work in {0} days.', days)
    : group === 'back'
      ? t('Your back hasn’t had any work in {0} days.', days)
      : group === 'chest'
        ? t('Your chest hasn’t had any work in {0} days.', days)
        : t('Your shoulders haven’t had any work in {0} days.', days)

/** The words of a hint: [main line, follow-up]. */
export function hintText(h: RecoveryHint | null | undefined, today: string = todayISO()): [string, string] | null {
  if (!h) return null
  const day = hintDay(h.day, today)
  if (h.kind === 'rest') return [t('Rest day, good timing.'), regionLine(h.region, day)]
  if (h.kind === 'lighter') return [regionLine(h.region, day), t('Go a bit lighter today, or swap the session.')]
  if (h.kind === 'split')
    return [regionLine(h.region, day), h.region === 'legs' ? t('Upper body today?') : t('Legs today?')]
  if (h.kind === 'covered') return [groupLine(h.group, h.days), t('Today’s plan takes care of that.')]
  if (h.kind === 'neglect') return [groupLine(h.group, h.days), t('A few sets today would be nice.')]
  return null
}

/**
 * Settings → Recovery tips switched on or off. On also brings back a card put away for today with
 * its ×: a switch that says on while the card stays gone read as broken (Discord, 2026-11-05).
 * Mutates the draft `s`.
 */
export function setRecoveryHint<D extends { recoveryHint?: unknown; recoveryHintDay?: unknown }>(s: D, on: unknown): D {
  s.recoveryHint = !!on
  if (on) s.recoveryHintDay = null
  return s
}
