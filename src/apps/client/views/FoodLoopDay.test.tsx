// @vitest-environment happy-dom
// What the food diary says of a day while a loop runs (#611): the next routine is not planned, and today is a rest day
// only until a workout is logged.
import { beforeEach, describe, expect, it } from 'vitest'
import { todayISO } from '@forklift/core/format'
import { addDays } from '@forklift/core/time'
import { aDay } from '../test/utils/food-fixtures.ts'
import { foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { useStore } from '../store/useStore.ts'
import Food from './Food.tsx'

const TODAY = todayISO()
const base = { energy: 2400 }
const screen = foodScreen()
const open = (date = TODAY) => screen.open(`/food?date=${date}`, { '/food': <Food /> })
const train = (over: object = {}) =>
  useStore.setState(st => ({
    S: {
      ...st.S,
      routines: ['Push', 'Pull'].map(id => ({ id, name: id, ex: [] })),
      workouts: [],
      week: {},
      dayPlan: {},
      rotation: { id: 'r', sequence: ['Push', 'Pull'], label: '' },
      queue: { ids: ['Push', 'Pull'], since: 1, startsOn: '2026-01-05', label: '', rotationId: 'r' },
      ...over
    }
  }))

let training: boolean
let source: string
beforeEach(() => {
  training = false
  source = 'gym'
  serveFood({
    'food.diary.day': ({ date }: { date: string }) => aDay(date, []),
    'food.targets.get': () => {
      const delta = training ? 200 : -150
      return { current: { energy: 2400 + delta }, base, day: { training, delta }, history: [] }
    },
    'food.stack.list': () => ({ items: [] }),
    'food.intakes.list': () => ({ items: [] }),
    'food.savedMeals.list': () => ({ items: [] }),
    'food.me.get': () => ({
      user: { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: { dayTargets: { source } } }
    })
  })
})
const text = () => document.body.textContent ?? ''

describe('a day in a loop', () => {
  it('today is open: what is next, and less until a workout is done', async () => {
    train()
    await open()
    await screen.until(() => expect(text()).toContain('No workout yet: 150 kcal less'))
    expect(text()).toContain('Next: Push')
    expect(text()).not.toContain('Rest day')
  })

  it('a day set by hand is planned', async () => {
    train({ dayPlan: { [TODAY]: 'Pull' } })
    training = true
    await open()
    await screen.until(() => expect(text()).toContain('Training day: 200 kcal more'))
    expect(text()).toContain('Planned: Pull')
  })

  it('a rest day set by hand is a rest day', async () => {
    train({ dayPlan: { [TODAY]: 'rest' } })
    await open()
    await screen.until(() => expect(text()).toContain('Rest day: 150 kcal less'))
  })

  it('so is an open day to come', async () => {
    train()
    await open(addDays(TODAY, 2))
    await screen.until(() => expect(text()).toContain('Rest day: 150 kcal less'))
  })

  it('today with everything planned for later days says one thing', async () => {
    train({ dayPlan: { [addDays(TODAY, 1)]: 'Push', [addDays(TODAY, 2)]: 'Pull' } })
    await open()
    await screen.until(() => expect(text()).toContain('No workout yet: 150 kcal less'))
    expect(text()).not.toContain('Rest day')
    expect(document.querySelector('.food-train')).toBeNull()
  })

  it('with weekdays of food’s own, a workout changes nothing and none is waited for', async () => {
    source = 'weekdays'
    train()
    await open()
    await screen.until(() => expect(text()).toContain('Rest day: 150 kcal less'))
  })

  it('without a loop nothing changes', async () => {
    train({ queue: null })
    await open()
    await screen.until(() => expect(text()).toContain('Rest day: 150 kcal less'))
  })
})
