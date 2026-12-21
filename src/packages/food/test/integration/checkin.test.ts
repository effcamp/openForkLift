import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { freshDb, run, setOld, signUp } from '../helpers'
import { useTrainingSource } from '@/modules/training/source'
import { bodyWeights } from '@/db/schema'
import { eq } from 'drizzle-orm'
import { checkIns } from '@/db/schema'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
const TODAY = new Date().toISOString().slice(0, 10)
const day = (n: number) => new Date(Date.parse(TODAY + 'T12:00:00Z') - n * 86_400_000).toISOString().slice(0, 10)

/** The answer there is, as the database has it. */
const answered = async () => (await h.db.select().from(checkIns).where(eq(checkIns.userId, alice.id)))[0]

beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  await run(alice, 'me.update', { settings: { profile: { goal: 'lose', pace: 'normal', sex: 'male', birthYear: 1996, heightCm: 180, everyday: 'sitting', trainingDays: 4 } } })
  await run(alice, 'targets.set', { effectiveFrom: day(60), targets: { energy: 2000, protein: 170, fat: 70, carbohydrate: 180, water: 3000 } })
})
afterAll(() => h.close())

describe('weekly check-in', () => {
  it('waits for data and says what is missing', async () => {
    const r = await run(alice, 'checkIn.get', { date: TODAY })
    expect(r.status).toBe(200)
    expect(r.json).toMatchObject({ ready: false, due: false, proposal: null, missing: { completeDays: 7, weighIns: 3, days: 17 } })
  })

  it('finds a higher burn than the guess when eating 2000 kcal still loses 0.7 kg a week, and proposes more food', async () => {
    // 6 weeks: 2000 kcal a day, weight down 0.1 kg a day => burn ~2770 kcal
    for (let n = 42; n >= 1; n--) {
      if (n % 5 !== 0) await run(alice, 'diary.add', { date: day(n), mealSlot: 'lunch', custom: { name: 'Food', nutrients: { energy: 2000, protein: 170 } }, amount: 1, unit: 'serving', sourceKind: 'custom' })
      if (n % 2 === 0) await h.db.insert(bodyWeights).values({ userId: alice.id, date: day(n), weightKg: 90 - (42 - n) * 0.1 })
    }
    const r = await run(alice, 'checkIn.get', { date: TODAY })
    expect(r.json.ready).toBe(true)
    expect(r.json.due).toBe(true)
    expect(r.json.estimate.tdee).toBeGreaterThan(r.json.estimate.prior)
    expect(r.json.estimate.basis.meanIntake).toBe(2000)
    expect(r.json.pace.kgPerWeek).toBe(-0.5)
    // more food, but only halfway there, protein kept
    expect(r.json.proposal.energy).toBeGreaterThan(2000)
    expect(r.json.proposal.energy).toBeLessThan(r.json.proposal.raw)
    expect(r.json.proposal.protein).toBe(170)
  })

  it('accepting makes the proposal today\'s targets, keeps water, and the next one is due in a week', async () => {
    const before = (await run(alice, 'checkIn.get', { date: TODAY })).json.proposal
    const d = await run(alice, 'checkIn.decide', { action: 'accept', date: TODAY })
    expect(d.status).toBe(200)
    expect(d.json.checkIn).toMatchObject({ status: 'accepted', previous: { energy: 2000 } })
    const t = await run(alice, 'targets.get', { date: TODAY })
    expect(t.json.current).toMatchObject({ energy: before.energy, protein: 170, water: 3000 })
    const after = await run(alice, 'checkIn.get', { date: TODAY })
    expect(after.json.due).toBe(false)
    expect(after.json.history).toHaveLength(1)
    // accepting twice on the same day would move the targets again on the same data
    expect((await run(alice, 'checkIn.decide', { action: 'accept', date: TODAY })).status).toBe(409)
    // nor does a skip take back what was accepted, sent at the same moment as another answer or not
    const skip = await run(alice, 'checkIn.decide', { action: 'skip', date: TODAY })
    expect(skip).toMatchObject({ status: 409, json: { error: { code: 'already_checked_in' } } })
    expect(await answered()).toMatchObject({ status: 'accepted' })
    // a week later it is due again
    await h.db.update(checkIns).set({ date: day(7) }).where(eq(checkIns.userId, alice.id))
    expect((await run(alice, 'checkIn.get', { date: TODAY })).json.due).toBe(true)
  })

  it('skip records the week without touching targets; edit needs numbers; far-off dates are not trusted', async () => {
    const t0 = (await run(alice, 'targets.get', { date: TODAY })).json.current
    expect((await run(alice, 'checkIn.decide', { action: 'skip', date: TODAY })).json.checkIn.status).toBe('skipped')
    expect((await run(alice, 'targets.get', { date: TODAY })).json.current).toEqual(t0)
    expect((await run(alice, 'checkIn.decide', { action: 'edit', date: TODAY })).status).toBe(400)
    const far = await run(alice, 'checkIn.decide', { action: 'skip', date: '2099-01-01' })
    expect(far.json.checkIn.date).toBe(TODAY)
  })

  it('takes one set of targets when two devices answer at the same moment', async () => {
    const edit = (energy: number) =>
      run(alice, 'checkIn.decide', { action: 'edit', date: TODAY, targets: { energy, protein: 170, carbohydrate: 200, fat: 70 } })
    for (let n = 0; n < 5; n++) {
      await h.db.delete(checkIns).where(eq(checkIns.userId, alice.id))
      const [a, b] = await Promise.all([edit(2100), edit(2300), run(alice, 'checkIn.decide', { action: 'skip', date: TODAY })])
      // the skip is taken when it came first; of the two edits one is, whatever the order
      expect([a.status, b.status].toSorted((x, y) => x - y)).toEqual([200, 409])
      const applied = { energy: a.status === 200 ? 2100 : 2300, protein: 170, carbohydrate: 200, fat: 70 }
      expect(await answered()).toMatchObject({ status: 'edited', applied })
      expect(await run(alice, 'targets.get', { date: TODAY })).toMatchObject({ json: { current: applied } })
    }
    await h.db.delete(checkIns).where(eq(checkIns.userId, alice.id))
  })

  it('a pace in % of body weight and per-kg macros both follow the trend weight', async () => {
    await run(alice, 'me.update', { settings: { checkIn: { pctPerWeek: -0.5, kgPerWeek: -1 }, macroPerKg: { protein: 2.2, fat: 0.8 } } })
    const r = await run(alice, 'checkIn.get', { date: TODAY })
    const kg = r.json.trendKg as number
    // the % wins over a kg pace that is still stored
    expect(r.json.pace).toEqual({ kgPerWeek: Math.round(-0.5 * kg) / 100, reached: false, pctPerWeek: -0.5 })
    expect(r.json.pace.kgPerWeek).toBeLessThan(-0.4)
    expect(r.json.pace.kgPerWeek).toBeGreaterThan(-0.46)
    expect(r.json.proposal.protein).toBe(Math.round((2.2 * kg) / 5) * 5)
    expect(r.json.proposal.fat).toBe(Math.round((0.8 * kg) / 5) * 5)
    // out of range is refused, and switching both off brings the old behaviour back
    expect((await run(alice, 'me.update', { settings: { macroPerKg: { protein: 9 } } })).status).toBe(400)
    expect((await run(alice, 'me.update', { settings: { checkIn: { pctPerWeek: -3 } } })).status).toBe(400)
    await run(alice, 'me.update', { settings: { checkIn: {}, macroPerKg: null } })
    const back = await run(alice, 'checkIn.get', { date: TODAY })
    expect(back.json.pace).toEqual({ kgPerWeek: -0.5, reached: false })
    expect(back.json.proposal.protein).toBe(170)
  })

  it('aims to hold the goal weight once the trend reaches it', async () => {
    await setOld(alice, { targetWeightKg: 88 })
    const r = await run(alice, 'checkIn.get', { date: TODAY })
    expect(r.json.pace).toEqual({ kgPerWeek: 0, reached: true })
  })

  it('eases the pace off over the last stretch before the goal weight, unless switched off', async () => {
    const first = await run(alice, 'checkIn.get', { date: TODAY })
    const kg = first.json.trendKg as number
    // one kilo to go on a 0.5 kg pace: the stretch is 2 kg, so half the pace is left
    await setOld(alice, { targetWeightKg: Math.round((kg - 1) * 10) / 10, checkIn: { kgPerWeek: -0.5 } })
    const r = await run(alice, 'checkIn.get', { date: TODAY })
    expect(r.json.pace.reached).toBe(false)
    expect(r.json.pace.fullKgPerWeek).toBe(-0.5)
    expect(r.json.pace.taper).toBeGreaterThan(0.4)
    expect(r.json.pace.taper).toBeLessThan(0.6)
    expect(r.json.pace.kgPerWeek).toBeCloseTo(-0.5 * r.json.pace.taper, 2)
    // a smaller deficit means more to eat than at the full pace
    await run(alice, 'me.update', { settings: { checkIn: { kgPerWeek: -0.5, taper: false } } })
    const off = await run(alice, 'checkIn.get', { date: TODAY })
    expect(off.json.pace).toEqual({ kgPerWeek: -0.5, reached: false })
    expect(r.json.proposal.raw).toBeGreaterThan(off.json.proposal.raw)
    // far from the goal nothing changes
    await setOld(alice, { targetWeightKg: Math.round(kg - 10), checkIn: { kgPerWeek: -0.5 } })
    const far = await run(alice, 'checkIn.get', { date: TODAY })
    expect(far.json.pace).toEqual({ kgPerWeek: -0.5, reached: false })
    await setOld(alice, { targetWeightKg: null, checkIn: {} })
  })

  it('puts the gym\'s lifts next to the diet: a slipping bench on a cut, sessions inside the burn', async () => {
    const push = (ago: number, w: number) => ({ d: day(ago), name: 'Push', start: 0, end: 3_600_000, entries: [{ id: '0025', sets: [{ w, r: 1, done: true }] }] })
    useTrainingSource({ state: async () => ({ workouts: [push(25, 110), push(18, 111), push(9, 105), push(2, 106)] }) })
    const r = await run(alice, 'checkIn.get', { date: TODAY })
    useTrainingSource(null)
    expect(r.json.training.verdict).toBe('slipping')
    expect(r.json.training.trends[0]).toMatchObject({ key: 'bench', before: 111, now: 106 })
    expect(r.json.training.sessions).toBe(3) // the one 25 days ago is outside the 3 weeks
    expect(r.json.training.kcal).toBeGreaterThan(0)
  })
})
