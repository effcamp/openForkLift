// The weekly check-in around the adaptive expenditure estimate: what you really burn (from what you
// ate and how your trend weight moved), what that means for your targets, and a record of what you
// decided. Nothing changes on its own: the person accepts, edits or skips.
import { desc, eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { Db } from '@/db'
import { body, type BodyProfile } from '@/modules/body/source'
import { checkIns, type MacroTargets } from '@/db/schema'
import { consecutiveDays, estimateExpenditure, KCAL_PER_KG, proposeTargets, typicalDay, type ExpDay, type ExpResult } from '@/lib/expenditure'
import { PACE_KG_PER_WEEK, sessionKcal, suggestTargets } from '@forklift/contract/food/targets'
import { liftTrends, strengthVerdict } from '@/lib/training'
import { HttpError } from '@/server/http'
import { training as gymTraining } from '../training/source'
import type { User } from '@/server/user'
import { loggedDays } from '../diary/days'
import { setTargets, targetHistory, targetsOn } from '../account/service'
import type { decideSchema } from '@forklift/contract/food/schemas'

// Days of history the estimate walks through: all of it for two years, so that it is the same number
// wherever it is shown, however far back a screen looks.
const LOOKBACK = 760
export const READY = 0.25 // confidence, 0..1
const DAY = 86_400_000
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / DAY)

/**
 * The soft landing: over the last stretch before the goal weight the pace fades, so the diet does
 * not end on a cliff. The stretch is four weeks at the full pace (at least 1 kg); inside it the pace
 * shrinks with the distance left, never below a quarter of the full pace.
 */
export function taperFactor(kgPerWeek: number, trendKg: number | null, goalKg: number | null | undefined): number {
  if (!kgPerWeek || trendKg === null || !goalKg) return 1
  const left = kgPerWeek < 0 ? trendKg - goalKg : goalKg - trendKg
  if (left <= 0) return 1
  const stretch = Math.max(1, 4 * Math.abs(kgPerWeek))
  return left >= stretch ? 1 : Math.max(0.25, Math.round((left / stretch) * 100) / 100)
}

/** kg per week the person is aiming for: their own setting, else the survey goal and pace. */
// The pace the profile's goal stands for, when no pace of its own was set.
function profilePace(p: User['settings']['profile']): number {
  if (!p || p.goal === 'maintain') return 0
  if (p.goal === 'recomp') return -0.1
  return (p.goal === 'lose' ? -1 : 1) * PACE_KG_PER_WEEK[p.goal][p.pace ?? 'normal']
}

export function wantedPace(user: User, trendKg: number | null): { kgPerWeek: number; reached: boolean; pctPerWeek?: number; /** share of the full pace left near the goal, only when it is easing off */ taper?: number; fullKgPerWeek?: number } {
  const s = user.settings
  const pct = s.checkIn?.pctPerWeek
  const bodyKg = trendKg
  // a pace in % of body weight slows down by itself as the weight comes off
  const kg = (pct !== undefined && bodyKg ? Math.round(pct * bodyKg) / 100 : s.checkIn?.kgPerWeek) ?? profilePace(s.profile)
  // past the goal weight the maths aims to hold it
  const goal = s.targetWeightKg
  const reached = !!goal && trendKg !== null && ((kg < 0 && trendKg <= goal) || (kg > 0 && trendKg >= goal))
  const pctOut = pct !== undefined && bodyKg ? { pctPerWeek: pct } : {}
  if (reached) return { kgPerWeek: 0, reached, ...pctOut }
  const f = s.checkIn?.taper === false ? 1 : taperFactor(kg, trendKg, goal)
  if (f < 1) return { kgPerWeek: Math.round(kg * f * 100) / 100, reached, ...pctOut, taper: f, fullKgPerWeek: kg }
  return { kgPerWeek: kg, reached, ...pctOut }
}

/** Daily kcal for the days logged in full (lib/full-days.ts), and every weigh-in, over the look-back window. */
async function dailyData(db: Db, user: User, from: string, to: string, targets: Awaited<ReturnType<typeof targetHistory>>) {
  const logged = await loggedDays(db, user, from, to, targets)
  const weights = (await body().weights(db, user.id, from, to)).map((w) => ({ date: w.date, kg: w.weightKg }))
  const by = new Map<string, { intake?: number; weightKg?: number }>()
  for (const d of logged) if (d.full) by.set(d.date, { intake: d.kcal })
  for (const w of weights) by.set(w.date, { ...by.get(w.date), weightKg: w.kg })
  return { by, logged, firstWeight: weights.sort((a, b) => a.date.localeCompare(b.date))[0]?.kg ?? null }
}

/** Sure enough of the estimate to propose targets from it. */
const isReady = (est: ExpResult) => est.basis !== null && est.confidence >= READY && est.points.some((p) => p.trendKg !== null)

/**
 * How many more days of logging everything and weighing in until there is an estimate, by playing them
 * through: a typical day each, with today the first of them. Undefined when it is not in sight.
 */
export function daysUntilReady(days: ExpDay[], prior: number): number | undefined {
  const typical = typicalDay(days, prior)
  const ahead = [...days]
  const last = days.at(-1)
  if (!last) return undefined
  for (let n = 1; n <= 42; n++) {
    ahead.push({ date: addDays(last.date, n), ...typical })
    if (isReady(estimateExpenditure(ahead, prior))) return n
  }
  return undefined
}

/** The starting guess before there is data: the survey's estimate, else the first target, else 31 kcal/kg. */
function priorFor(user: User, weightKg: number | null, firstTarget: number | undefined): number {
  const p = user.settings.profile
  if (p && weightKg) return suggestTargets({ ...p, weightKg }).tdee
  if (firstTarget) return firstTarget
  return weightKg ? Math.round(31 * weightKg) : 2200
}

const floorFor = (user: User) => {
  const p = user.settings.profile
  const sex = p?.sex === 'other' && p.calcAs ? p.calcAs : p?.sex
  return sex === 'female' ? 1200 : sex === 'male' ? 1500 : 1350
}

/**
 * The person as the maths sees them: with the gym's profile plugged in (the one API), its goal
 * weight is the one that counts (none there means none), and its sex, birth year and height win
 * over the copies the setup screen saved.
 */
export function withGymBody(user: User, gym: BodyProfile | null): User {
  if (!gym) return user
  const p = user.settings.profile
  const profile = p && { ...p, ...(gym.sex ? { sex: gym.sex, calcAs: undefined } : {}), ...(gym.birthYear ? { birthYear: gym.birthYear } : {}), ...(gym.heightCm ? { heightCm: gym.heightCm } : {}) }
  return { ...user, settings: { ...user.settings, profile, targetWeightKg: gym.goalKg } }
}

/**
 * What the person burns and their trend weight, from everything logged up to yesterday. The check-in,
 * the screen about food and weight and the MCP tools all read this one, so they show the same numbers.
 */
export async function burnOf(db: Db, owner: User, today: string) {
  const src = body()
  const user = withGymBody(owner, src.profile ? await src.profile(db, owner.id) : null)
  // today is not over: the estimate runs up to yesterday
  const to = addDays(today, -1)
  const targets = await targetHistory(db, user.id)
  const { by, logged, firstWeight } = await dailyData(db, user, addDays(to, -(LOOKBACK - 1)), to, targets)
  const first = [...by.keys()].sort()[0] ?? null
  const days = consecutiveDays(first ?? to, to, by)
  const prior = priorFor(user, firstWeight, targets[0]?.targets.energy)
  const est = estimateExpenditure(days, prior)
  const trendKg = [...est.points].reverse().find((p) => p.trendKg !== null)?.trendKg ?? null
  const ready = isReady(est)
  // what is still missing before the first estimate, in plain numbers
  const recent = days.slice(-21)
  const missing = ready ? null : { completeDays: Math.max(0, 7 - recent.filter((d) => d.intake !== undefined).length), weighIns: Math.max(0, 3 - recent.filter((d) => d.weightKg !== undefined).length), days: daysUntilReady(days, prior) }
  return { user, to, targets, logged, first, days, prior, est, trendKg, ready, missing }
}

export async function checkInState(db: Db, owner: User, today: string) {
  const { user, to, targets, prior, est, trendKg, ready, missing } = await burnOf(db, owner, today)
  const current = targetsOn(targets, today) ?? {}
  const pace = wantedPace(user, trendKg)
  const [last] = await db.select().from(checkIns).where(eq(checkIns.userId, user.id)).orderBy(desc(checkIns.date)).limit(1)
  const history = await db.select().from(checkIns).where(eq(checkIns.userId, user.id)).orderBy(desc(checkIns.date)).limit(12)
  const due = ready && !user.settings.checkIn?.paused && (!last || daysBetween(last.date, today) >= 7)
  const proposal = ready ? proposeTargets({ tdee: est.tdee, trendKg: trendKg!, kgPerWeek: pace.kgPerWeek, current, floor: floorFor(user), perKg: user.settings.macroPerKg }) : null
  // the gym: strength next to the diet, and what the sessions roughly cost (already inside the estimate)
  const og = await gymTraining(db, user.id, addDays(today, -34), today, { today })
  const recentSessions = og.workouts.filter((w) => w.d >= addDays(today, -20) && w.d <= to)
  const trends = og.linked ? liftTrends(og.workouts, today) : []
  const trainingInfo = og.linked
    ? {
        sessions: recentSessions.length,
        kcal: recentSessions.reduce((a, w) => a + (sessionKcal(w.minutes, trendKg) ?? 0), 0),
        trends,
        verdict: strengthVerdict(trends),
      }
    : null
  return {
    today,
    ready,
    due,
    paused: !!user.settings.checkIn?.paused,
    /** the goal weight the soft landing aims at, kg */
    goalKg: user.settings.targetWeightKg ?? null,
    estimate: { tdee: est.tdee, prior, confidence: est.confidence, basis: est.basis, points: est.points.slice(-56).map((p) => ({ date: p.date, tdee: p.tdee, trendKg: p.trendKg })) },
    trendKg,
    pace,
    current,
    proposal,
    missing,
    training: trainingInfo,
    last: last ?? null,
    history,
  }
}

export async function decideCheckIn(db: Db, user: User, today: string, input: z.infer<typeof decideSchema>) {
  const state = await checkInState(db, user, today)
  if (!state.ready || !state.proposal) throw new HttpError(409, 'not_ready', 'Not enough data for a check-in yet')
  if (input.action === 'edit' && !input.targets) throw new HttpError(400, 'targets_required', 'Send the edited targets')
  // once a day: accepting twice would move the targets halfway again on the same data
  if (input.action !== 'skip' && state.last?.date === today && state.last.status !== 'skipped') throw new HttpError(409, 'already_checked_in', 'You already checked in today')
  const { energy, protein, carbohydrate, fat } = state.proposal
  const proposed: MacroTargets = { energy, protein, carbohydrate, fat }
  const applied: MacroTargets | null = input.action === 'accept' ? proposed : input.action === 'edit' ? input.targets! : null
  const b = state.estimate.basis!
  const explanation = {
    meanIntake: b.meanIntake,
    completeDays: b.completeDays,
    windowDays: b.days,
    weighIns: b.weighIns,
    trendChangeKg: b.trendChangeKg,
    kgPerWeek: state.pace.kgPerWeek,
    goalReached: state.pace.reached,
    rawTarget: state.proposal.raw,
    confidence: state.estimate.confidence,
    kcalPerKg: KCAL_PER_KG,
  }
  const values = { userId: user.id, date: today, tdee: state.estimate.tdee, trendKg: state.trendKg, previous: state.current, proposed, applied, explanation, status: (input.action === 'accept' ? 'accepted' : input.action === 'edit' ? 'edited' : 'skipped') as 'accepted' | 'edited' | 'skipped' }
  const [row] = await db.insert(checkIns).values(values).onConflictDoUpdate({ target: [checkIns.userId, checkIns.date], set: values }).returning()
  // accepted targets are ordinary targets from today on; fibre, water and the rest stay as they were
  if (applied) await setTargets(db, user.id, { effectiveFrom: today, targets: { ...state.current, ...applied } })
  return row
}
