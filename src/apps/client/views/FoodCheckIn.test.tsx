// @vitest-environment happy-dom
// The weekly check-in as a person answers it: the proposal taken, changed or skipped, and the goal it
// works towards. What was typed stays when a save fails, and a change to one setting leaves the others.
import { beforeEach, expect, it } from 'vitest'
import type { CheckInState, FoodSettings, FoodUser, Macros } from '@forklift/contract/food/types'
import { todayISO } from '@forklift/core/format'
import { BROKE, OFFLINE, foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { useStore } from '../store/useStore.ts'
import FoodCheckIn from './FoodCheckIn.tsx'

const PROPOSAL = { energy: 2310, protein: 160, carbohydrate: 240, fat: 70, raw: 2420, steady: false }

let user: FoodUser
let current: Macros
/** This week's answer, once there is one. */
let answered: CheckInState['last']
/** Set to hold back the answers to changed settings, as a slow connection does. */
let slow: Promise<void> | null

const state = (): CheckInState => ({
  today: todayISO(),
  ready: true,
  due: !answered,
  paused: user.settings.checkIn?.paused ?? false,
  goalKg: null,
  training: null,
  estimate: { tdee: 2600, prior: 2500, confidence: 0.8, basis: null, points: [] },
  trendKg: 80,
  pace: { kgPerWeek: user.settings.checkIn?.kgPerWeek ?? 0, reached: false },
  current,
  // as the server: a proposal is there after the answer too, for next week
  proposal: PROPOSAL,
  missing: null,
  last: answered,
  history: []
})
const serve = () =>
  serveFood({
    'food.me.get': () => ({ user }),
    'food.me.update': async ({ settings }: { settings: FoodSettings }) => {
      user = { ...user, settings: { ...user.settings, ...settings } }
      const answer = { user }
      await slow
      return answer
    },
    'food.checkIn.get': () => state(),
    'food.checkIn.decide': ({ action, targets }: { action: string; targets?: Macros }) => {
      const { energy, protein, carbohydrate, fat } = targets ?? PROPOSAL
      const applied = action === 'skip' ? null : { energy, protein, carbohydrate, fat }
      const status = action === 'skip' ? 'skipped' : action === 'edit' ? 'edited' : 'accepted'
      answered = { id: 'c1', date: todayISO(), tdee: 2600, status, applied, previous: current }
      current = applied ?? current
      return { ok: true }
    }
  })

let s: ReturnType<typeof serve>
const screen = foodScreen()
const open = () => screen.open('/food/checkin', { '/food/checkin': <FoodCheckIn /> })

beforeEach(() => {
  user = {
    id: 'u',
    energyUnit: 'kcal',
    unitSystem: 'metric',
    settings: { checkIn: { kgPerWeek: -0.5, taper: false } }
  }
  current = { energy: 2200, protein: 150, carbohydrate: 230, fat: 65 }
  answered = null
  slow = null
  s = serve()
  useStore.setState(st => ({ S: { ...st.S, unit: 'kg' } }))
})

it('takes the new targets', async () => {
  await open()
  await screen.tap('Use the new targets')
  await screen.until(() => expect(screen.said()).toBe('New targets saved.'))
  expect(s.sent('food.checkIn.decide')).toEqual([{ date: todayISO(), action: 'accept' }])
  // answered for this week, and the new targets are the ones there are now
  await screen.until(() => expect(screen.page()).toContain('A preview of next week'))
  expect(screen.page()).toContain('Energy2,310 kcal2,310 kcal')
})

it('skips a week without touching the targets', async () => {
  await open()
  await screen.tap('Skip this week')
  await screen.until(() => expect(screen.said()).toBe('Skipped. Your targets stay as they are.'))
  expect(s.sent('food.checkIn.decide')).toEqual([{ date: todayISO(), action: 'skip' }])
  expect(current.energy).toBe(2200)
})

it('takes the targets as they were changed, typed in kJ too', async () => {
  user = { ...user, energyUnit: 'kj' }
  await open()
  await screen.until(() => expect(screen.page()).toContain('kJ'))
  await screen.tap('Edit')
  expect(await screen.value('Energy')).toBe('9665')
  await screen.type('Energy', '10000')
  await screen.type('Protein', '175')
  await screen.tap('Save')
  await screen.until(() => expect(screen.sheet()).toBeNull())
  expect(s.sent('food.checkIn.decide')).toEqual([
    {
      date: todayISO(),
      action: 'edit',
      targets: { energy: 2390, protein: 175, carbohydrate: 240, fat: 70 }
    }
  ])
})

it('changed targets that could not be saved stay in the sheet, to send again', async () => {
  await open()
  await screen.tap('Edit')
  await screen.type('Energy', '2250')
  s.online = false
  await screen.tap('Save')
  await screen.until(() => expect(screen.said()).toBe(OFFLINE))
  expect(await screen.value('Energy')).toBe('2250')
  s.online = true
  await screen.tap('Save')
  await screen.until(() => expect(screen.said()).toBe('New targets saved.'))
  await screen.until(() => expect(screen.sheet()).toBeNull())
  expect(current).toEqual({ energy: 2250, protein: 160, carbohydrate: 240, fat: 70 })
})

it('a proposal that could not be taken is still there', async () => {
  await open()
  s.fail('food.checkIn.decide', 500)
  await screen.tap('Use the new targets')
  await screen.until(() => expect(screen.said()).toBe(BROKE))
  expect(await screen.can('Use the new targets')).toBe(true)
  expect(current.energy).toBe(2200)
})

it('changes the pace and pauses, each without losing the other settings', async () => {
  await open()
  await screen.tap(/^Pace.*Lose 0.5 kg/)
  await screen.tap(/^Lose 0.25 kg/)
  await screen.until(() => expect(user.settings.checkIn).toEqual({ kgPerWeek: -0.25, taper: false }))
  await screen.tap('Pause the check-in')
  await screen.until(() => expect(user.settings.checkIn).toEqual({ kgPerWeek: -0.25, taper: false, paused: true }))
  await screen.until(async () => expect(await screen.isOn('Pause the check-in')).toBe(true))
})

it('keeps two changes made one right after the other', async () => {
  await open()
  await screen.get('Pause the check-in')
  let answer = () => {}
  slow = new Promise(r => {
    answer = r
  })
  await screen.tap('Pause the check-in')
  await screen.tap('%')
  answer()
  await screen.until(() => expect(user.settings.checkIn).toEqual({ pctPerWeek: -0.75, taper: false, paused: true }))
})

it('a change made when the settings could not be read keeps the rest of them', async () => {
  s.fail('food.me.get', 500)
  await open()
  await screen.get('Pause the check-in')
  s.fail('food.me.get', null)
  await screen.tap('Pause the check-in')
  await screen.until(() => expect(user.settings.checkIn).toEqual({ kgPerWeek: -0.5, taper: false, paused: true }))
})

it('keeps the goal weight with the body weight, without a connection too', async () => {
  await open()
  await screen.tap(/^Goal weight/)
  await screen.type('Goal weight (kg)', '76.5')
  s.online = false
  await screen.tap('Save')
  await screen.until(() => expect(useStore.getState().S.targetW).toBe(76.5))
})
