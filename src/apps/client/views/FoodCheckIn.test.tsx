// @vitest-environment happy-dom
// The weekly check-in as a person answers it: the proposal taken, changed or skipped, and the goal it
// works towards. What was typed stays when a save fails, and a change to one setting leaves the others.
import { beforeEach, expect, it } from 'vitest'
import type { CheckInRow, CheckInState, FoodSettings, FoodUser, Macros } from '@forklift/contract/food/types'
import { todayISO } from '@forklift/core/format'
import { addDays } from '@forklift/core/time'
import { BROKE, OFFLINE, foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { Refuse } from '../test/utils/food-server.ts'
import { useStore } from '../store/useStore.ts'
import FoodCheckIn from './FoodCheckIn.tsx'
import FoodTargets from './FoodTargets.tsx'

const PROPOSAL = { energy: 2310, protein: 160, carbohydrate: 240, fat: 70, raw: 2420, steady: false }

let user: FoodUser
let current: Macros
/** The last answer, once there is one. */
let answered: CheckInState['last']
/** Set to take the next answer and lose the word of it on the way back. */
let lost: boolean
/** Set to answer on another device just before the next answer from here arrives. */
let crossing: (() => void) | null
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
/** Here, or on another device. */
function decide(action: string, targets?: Macros): CheckInRow {
  const { energy, protein, carbohydrate, fat } = targets ?? PROPOSAL
  const applied = action === 'skip' ? null : { energy, protein, carbohydrate, fat }
  const status = action === 'skip' ? 'skipped' : action === 'edit' ? 'edited' : 'accepted'
  answered = { id: 'c1', date: todayISO(), tdee: 2600, status, applied, previous: current }
  current = applied ?? current
  return answered
}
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
    'food.targets.get': () => ({ current, base: current, day: { training: null, delta: 0 }, history: [] }),
    'food.targets.set': ({ targets }: { targets: Macros }) => {
      current = targets
      return { target: { effectiveFrom: todayISO(), targets } }
    },
    'food.checkIn.decide': ({ action, targets }: { action: string; targets?: Macros }) => {
      crossing?.()
      crossing = null
      // as the server: an answer with targets is the day's last
      if (answered?.date === todayISO() && answered.status !== 'skipped') throw new Refuse(409, 'already_checked_in')
      const checkIn = decide(action, targets)
      if (lost) throw new Refuse(502)
      return { checkIn }
    }
  })

let s: ReturnType<typeof serve>
const screen = foodScreen()
const open = () => screen.open('/food/checkin', { '/food/checkin': <FoodCheckIn /> })
const ANSWERS = ['Use the new targets', 'Edit', 'Skip this week']
/** Which of the three answers can be tapped. */
const offered = async () => {
  await screen.until(() => expect(screen.page()).toContain('Protein150 g160 g'))
  const can: string[] = []
  for (const a of ANSWERS) if (screen.has(a) && (await screen.can(a))) can.push(a)
  return can
}

beforeEach(() => {
  user = {
    id: 'u',
    energyUnit: 'kcal',
    unitSystem: 'metric',
    settings: { checkIn: { kgPerWeek: -0.5, taper: false } }
  }
  current = { energy: 2200, protein: 150, carbohydrate: 230, fat: 65 }
  answered = null
  lost = false
  crossing = null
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
  // the server takes one answer a day: what was chosen is there, and nothing to tap again
  expect(screen.page()).toContain("Today's check-in: Accepted.")
  expect(ANSWERS.filter(screen.has)).toEqual([])
})

it('skips a week without touching the targets', async () => {
  await open()
  await screen.tap('Skip this week')
  await screen.until(() => expect(screen.said()).toBe('Skipped. Your targets stay as they are.'))
  expect(s.sent('food.checkIn.decide')).toEqual([{ date: todayISO(), action: 'skip' }])
  expect(current.energy).toBe(2200)
  // a skipped day can still take them
  await screen.until(() => expect(screen.page()).toContain('A preview of next week'))
  expect(screen.page()).not.toContain("Today's check-in")
  await screen.until(async () => expect(await offered()).toEqual(ANSWERS))
  await screen.tap('Use the new targets')
  await screen.until(() => expect(screen.page()).toContain("Today's check-in: Accepted."))
  expect(current.energy).toBe(2310)
  expect(ANSWERS.filter(screen.has)).toEqual([])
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
  await screen.until(() => expect(screen.page()).toContain("Today's check-in: Edited."))
  expect(ANSWERS.filter(screen.has)).toEqual([])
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
  await screen.until(async () => expect(await offered()).toEqual(ANSWERS))
  expect(current.energy).toBe(2200)
})

it('without a connection the answers stay, and work once it is back', async () => {
  await open()
  await offered()
  s.online = false
  await screen.tap('Use the new targets')
  await screen.until(() => expect(screen.said()).toBe(OFFLINE))
  await screen.until(async () => expect(await offered()).toEqual(ANSWERS))
  s.online = true
  await screen.tap('Use the new targets')
  await screen.until(() => expect(screen.page()).toContain("Today's check-in: Accepted."))
  expect(current.energy).toBe(2310)
})

it('shows the answer also when the check-in cannot be read again after it', async () => {
  await open()
  await offered()
  s.fail('food.checkIn.get', 500)
  await screen.tap('Use the new targets')
  await screen.until(() => expect(screen.page()).toContain("Today's check-in: Accepted."))
  expect(screen.page()).toContain('Energy2,310 kcal2,310 kcal')
  expect(ANSWERS.filter(screen.has)).toEqual([])
})

it('an answer that was taken though the word of it got lost shows as taken', async () => {
  await open()
  lost = true
  await screen.tap('Use the new targets')
  await screen.until(() => expect(screen.said()).toBe(BROKE))
  await screen.until(() => expect(screen.page()).toContain("Today's check-in: Accepted."))
  expect(ANSWERS.filter(screen.has)).toEqual([])
})

it('an answer given on another device takes the place of the buttons', async () => {
  await open()
  await offered()
  decide('accept')
  await screen.tap('Use the new targets')
  await screen.until(() => expect(screen.said()).toBe('You already checked in today.'))
  await screen.until(() => expect(screen.page()).toContain("Today's check-in: Accepted."))
  expect(ANSWERS.filter(screen.has)).toEqual([])
  expect(s.sent('food.checkIn.decide')).toEqual([])
})

it('a skip does not undo an answer given on another device', async () => {
  await open()
  await offered()
  decide('accept')
  await screen.tap('Skip this week')
  await screen.until(() => expect(screen.said()).toBe('You already checked in today.'))
  await screen.until(() => expect(screen.page()).toContain("Today's check-in: Accepted."))
  expect(answered?.status).toBe('accepted')
  expect(ANSWERS.filter(screen.has)).toEqual([])
})

it('a skip that crosses an answer on another device leaves it, and says so', async () => {
  await open()
  await offered()
  // both looked before either answered: only the server can tell
  crossing = () => decide('accept')
  await screen.tap('Skip this week')
  await screen.until(() => expect(screen.said()).toBe('You already checked in today.'))
  await screen.until(() => expect(screen.page()).toContain("Today's check-in: Accepted."))
  expect(answered?.status).toBe('accepted')
  expect(current.energy).toBe(2310)
  expect(ANSWERS.filter(screen.has)).toEqual([])
})

it('a skip without a connection is not sent, and can be tapped again', async () => {
  await open()
  await offered()
  s.online = false
  await screen.tap('Skip this week')
  await screen.until(() => expect(screen.said()).toBe(OFFLINE))
  await screen.until(async () => expect(await offered()).toEqual(ANSWERS))
  expect(answered).toBeNull()
})

it('closes the sheet when the answer was given on another device meanwhile', async () => {
  await open()
  await screen.tap('Edit')
  await screen.type('Energy', '2250')
  decide('accept')
  await screen.tap('Save')
  await screen.until(() => expect(screen.said()).toBe('You already checked in today.'))
  await screen.until(() => expect(screen.sheet()).toBeNull())
  await screen.until(() => expect(screen.page()).toContain("Today's check-in: Accepted."))
  expect(current.energy).toBe(2310)
})

it('offers the answers again on a later day', async () => {
  answered = { ...decide('accept'), date: addDays(todayISO(), -1) }
  current = { ...current, protein: 150 }
  await open()
  await screen.until(async () => expect(await offered()).toEqual(ANSWERS))
  expect(screen.page()).toContain('A preview of next week')
  expect(screen.page()).not.toContain("Today's check-in")
})

it('the targets can still be changed on their own screen after the answer', async () => {
  decide('accept')
  await screen.open('/food/checkin?from=targets', {
    '/food/checkin': <FoodCheckIn />,
    '/food/targets': <FoodTargets />
  })
  await screen.until(() => expect(screen.page()).toContain("Today's check-in: Accepted."))
  await screen.tap(/Targets/)
  await screen.type('Energy (kcal)', '2400')
  await screen.tap('Save')
  await screen.until(() => expect(screen.said()).toBe('Saved'))
  expect(current.energy).toBe(2400)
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
