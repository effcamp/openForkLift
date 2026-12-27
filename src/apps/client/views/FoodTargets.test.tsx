// @vitest-environment happy-dom
// The targets as a person changes them: what is typed is what the server keeps, in kcal and grams
// whatever it was typed in, a save that fails leaves the form as it was, and training days keep every
// tap, also the ones made before the server answered the last.
import { beforeEach, describe, expect, it } from 'vitest'
import { todayISO } from '@forklift/core/format'
import { addDays } from '@forklift/core/time'
import type { DayTargets, FoodSettings, FoodUser } from '@forklift/contract/food/types'
import { BROKE, OFFLINE, foodScreen, serveFood } from '../test/utils/food-screen.tsx'
import { useStore } from '../store/useStore.ts'
import FoodTargets from './FoodTargets.tsx'

const BASE: DayTargets = { energy: 2200, protein: 150, carbohydrate: 250, fat: 65, fibre: 30, water: 2500 }

let history: { effectiveFrom: string; targets: DayTargets }[]
let user: FoodUser
/** Set to hold back the answers to changed settings, as a slow connection does. */
let slow: Promise<void> | null

const serve = () =>
  serveFood({
    'food.targets.get': ({ date }: { date: string }) => {
      const base = history.filter(h => h.effectiveFrom <= date).at(-1)?.targets ?? null
      return { current: base, base, day: { training: null, delta: 0 }, history }
    },
    'food.targets.set': (row: (typeof history)[number]) => {
      history = [...history.filter(h => h.effectiveFrom !== row.effectiveFrom), row].sort((a, b) =>
        a.effectiveFrom.localeCompare(b.effectiveFrom)
      )
      return { target: row }
    },
    'food.me.get': () => ({ user }),
    'food.me.update': async ({ settings }: { settings: FoodSettings }) => {
      user = { ...user, settings: { ...user.settings, ...settings } }
      const answer = { user }
      await slow
      return answer
    }
  })

let s: ReturnType<typeof serve>
const screen = foodScreen()
const open = () => screen.open('/food/targets', { '/food/targets': <FoodTargets /> })

beforeEach(() => {
  history = [{ effectiveFrom: '2026-01-05', targets: BASE }]
  user = { id: 'u', energyUnit: 'kcal', unitSystem: 'metric', settings: {} }
  slow = null
  s = serve()
  useStore.setState(st => ({
    S: { ...st.S, unit: 'kg', bodyweight: [{ d: todayISO(), t: Date.now() - 1000, w: 80 }] }
  }))
})

describe('the daily targets', () => {
  it('saves what was typed from today on, with the numbers that were not touched', async () => {
    await open()
    expect(await screen.value('Energy (kcal)')).toBe('2200')
    expect(await screen.can('Save')).toBe(false) // nothing to save yet
    await screen.type('Energy (kcal)', '2400')
    await screen.type('Protein (g)', '165')
    await screen.type('Fibre (g)', '')
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    // an emptied one is not set, which is not a target of zero
    expect(s.sent('food.targets.set')).toEqual([
      {
        effectiveFrom: todayISO(),
        targets: { energy: 2400, protein: 165, carbohydrate: 250, fat: 65, water: 2500 }
      }
    ])
    expect(await screen.value('Energy (kcal)')).toBe('2400')
    expect(await screen.value('Fibre (g)')).toBe('')
    expect(await screen.can('Save')).toBe(false)
  })

  it('from a later day, leaves today as it is', async () => {
    const later = addDays(todayISO(), 7)
    await open()
    await screen.type('Energy (kcal)', '1900')
    await screen.pick('From', later)
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    expect(history.map(h => [h.effectiveFrom, h.targets.energy])).toEqual([
      ['2026-01-05', 2200],
      [later, 1900]
    ])
  })

  it('splits the energy by a preset', async () => {
    await open()
    await screen.type('Energy (kcal)', '2000')
    await screen.tap('Low carb 30/25/45')
    await screen.tap('Save')
    await screen.until(() => expect(s.sent('food.targets.set')).toHaveLength(1))
    expect(history.at(-1)?.targets).toMatchObject({ energy: 2000, protein: 150, carbohydrate: 125, fat: 100 })
  })

  it('takes kJ and fluid ounces, and keeps kcal and ml', async () => {
    user = { ...user, energyUnit: 'kj', unitSystem: 'imperial' }
    await open()
    await screen.until(() => expect(screen.has('Energy (kJ)')).toBe(true))
    await screen.type('Energy (kJ)', '10000')
    await screen.tap('Save')
    await screen.until(() => expect(s.sent('food.targets.set')).toHaveLength(1))
    // the water was not touched: it is not rounded to whole ounces and back
    expect(history.at(-1)?.targets).toMatchObject({ energy: 2390, water: 2500 })
  })

  it('keeps grams per kg with the grams they make now', async () => {
    await open()
    await screen.tap('Protein and fat per kg')
    await screen.type('Protein (g/kg)', '2.2')
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    expect(user.settings.macroPerKg).toEqual({ protein: 2.2, fat: 0.8 })
    // 80 kg, to 5 g; the carbs take what is left of the 2200 kcal
    expect(history.at(-1)?.targets).toMatchObject({ protein: 175, fat: 65, carbohydrate: 230 })
  })

  it('an emptied g per kg stays empty, and the grams stay as they are', async () => {
    user = { ...user, settings: { macroPerKg: { protein: 2, fat: 0.8 } } }
    await open()
    await screen.type('Protein (g/kg)', '')
    expect(await screen.value('Protein (g/kg)')).toBe('')
    // on the way to another number: the grams and the carbs follow it
    await screen.type('Protein (g/kg)', '2.2')
    await screen.type('Fat (g/kg)', '')
    expect(await screen.value('Fat (g/kg)')).toBe('')
    expect(screen.page()).toContain('Protein follows your weight')
    await screen.type('Energy (kcal)', '2400')
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    expect(user.settings.macroPerKg).toEqual({ protein: 2.2 })
    expect(history.at(-1)?.targets).toEqual({ ...BASE, energy: 2400, protein: 175, carbohydrate: 280 })
    await screen.until(async () => expect(await screen.can('Save')).toBe(false))
    expect(await screen.value('Protein (g/kg)')).toBe('2.2')
    expect(await screen.value('Fat (g/kg)')).toBe('')
  })

  it('with both g per kg emptied, nothing follows the weight any more', async () => {
    user = { ...user, settings: { macroPerKg: { protein: 2, fat: 0.8 } } }
    await open()
    await screen.type('Protein (g/kg)', '')
    await screen.type('Fat (g/kg)', '')
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    expect(user.settings.macroPerKg).toBeNull()
    await screen.until(async () => expect(await screen.isOn('Protein and fat per kg')).toBe(false))
    expect(await screen.value('Protein (g)')).toBe('150')
    expect(history.at(-1)?.targets).toEqual(BASE)
  })

  it('a g per kg typed again without a recent weigh-in keeps the grams there were', async () => {
    user = { ...user, settings: { macroPerKg: { protein: 2, fat: 0.8 } } }
    useStore.setState(st => ({ S: { ...st.S, bodyweight: [] } }))
    await open()
    await screen.type('Protein (g/kg)', '')
    await screen.type('Protein (g/kg)', '2.2')
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    expect(user.settings.macroPerKg).toEqual({ protein: 2.2, fat: 0.8 })
    expect(history.at(-1)?.targets).toEqual(BASE)
  })

  it('a save that fails keeps what was typed, to send again', async () => {
    await open()
    await screen.type('Energy (kcal)', '2350')
    s.fail('food.targets.set', 500)
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe(BROKE))
    expect(await screen.value('Energy (kcal)')).toBe('2350')
    s.fail('food.targets.set', null)
    s.online = false
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe(OFFLINE))
    expect(await screen.value('Energy (kcal)')).toBe('2350')
    expect(history).toHaveLength(1)
    s.online = true
    await screen.tap('Save')
    await screen.until(() => expect(screen.said()).toBe('Saved'))
    expect(history.at(-1)?.targets.energy).toBe(2350)
  })

  it('an answer that comes in while typing does not undo it', async () => {
    await open()
    await screen.type('Energy (kcal)', '2350')
    history = [...history, { effectiveFrom: todayISO(), targets: { ...BASE, energy: 2100 } }]
    // another change on this screen reads the targets again
    await screen.tap('More on training days')
    await screen.until(() => expect(screen.page()).toContain('2,100 kcal'))
    expect(await screen.value('Energy (kcal)')).toBe('2350')
  })
})

describe('training days', () => {
  const days = () => user.settings.dayTargets

  it('switches them on with weekdays of one’s own', async () => {
    await open()
    await screen.tap('More on training days')
    await screen.tap('Weekdays')
    await screen.until(() => expect(days()).toMatchObject({ enabled: true, source: 'weekdays', weekdays: [1, 3, 5] }))
    await screen.tap('Wednesday')
    await screen.tap('Saturday')
    await screen.until(() => expect(days()?.weekdays).toEqual([1, 5, 6]))
    expect(await screen.isOn('Saturday')).toBe(true)
    expect(await screen.isOn('Wednesday')).toBe(false)
  })

  it('keeps every tap made before the server answered the first', async () => {
    user.settings.dayTargets = { enabled: true, source: 'weekdays', weekdays: [1], extraKcal: 200 }
    await open()
    let answer = () => {}
    slow = new Promise(r => {
      answer = r
    })
    await screen.tap('Tuesday')
    await screen.tap('Thursday')
    await screen.tap('Increase Extra on a training day')
    await screen.tap('Increase Extra on a training day')
    answer()
    await screen.until(() => expect(days()).toMatchObject({ weekdays: [1, 2, 4], extraKcal: 300 }))
    expect(await screen.isOn('Tuesday')).toBe(true)
    expect(await screen.value('Extra on a training day')).toBe('300')
  })

  describe('go by a loop while it runs', () => {
    const train = (over: object) =>
      useStore.setState(st => ({
        S: {
          ...st.S,
          routines: ['a', 'b'].map(rid => ({ id: rid, name: rid.toUpperCase(), ex: [] })),
          week: { 1: ['a'], 2: ['b'], 4: ['a'], 5: ['b'], 6: ['a'] },
          rotation: { id: 'r', sequence: ['a', 'b'], label: '' },
          ...over
        }
      }))
    const queue = { ids: ['a', 'b'], since: 1, startsOn: '2026-01-05', label: '', rotationId: 'r' }
    const says = (what: string) => screen.until(() => expect(document.body.textContent).toContain(what))
    const PLANNED = 'A day with a workout done or planned counts as a training day.'
    beforeEach(() => {
      user.settings.dayTargets = { enabled: true, source: 'gym', weekdays: [], extraKcal: 200 }
    })

    it('the workouts a week that are set, not the weekdays from before it', async () => {
      train({ queue, weekTarget: 4 })
      await open()
      await says('267 kcal less on a rest day (4 training days a week)')
      expect(document.body.textContent).toContain('A loop has no fixed days.')
    })

    it('with none set, what the food setup says', async () => {
      user.settings.profile = { trainingDays: 2 } as FoodSettings['profile']
      train({ queue, weekTarget: null })
      await open()
      await says('(2 training days a week)')
      expect(document.body.textContent).not.toContain(PLANNED)
    })

    it('every day of the week says that no day is different', async () => {
      train({ queue, weekTarget: 7 })
      await open()
      await says('With 7 training days a week, every day has the same targets.')
      expect(document.body.textContent).not.toContain('less on a rest day')
    })

    it('without one running, the weekdays as before', async () => {
      train({ queue: null, weekTarget: 4 })
      await open()
      await says('(5 training days a week)')
      expect(document.body.textContent).toContain(PLANNED)
    })
  })

  it('takes the extra typed as a number', async () => {
    user.settings.dayTargets = { enabled: true, source: 'gym', weekdays: [1, 3, 5], extraKcal: 200 }
    await open()
    await screen.type('Extra on a training day', '350')
    await screen.until(() => expect(days()?.extraKcal).toBe(350))
    expect(await screen.value('Extra on a training day')).toBe('350')
  })

  it('an extra that is emptied and left stays what it was', async () => {
    user.settings.dayTargets = { enabled: true, source: 'gym', weekdays: [1, 3, 5], extraKcal: 200 }
    await open()
    await screen.type('Extra on a training day', '')
    expect(await screen.value('Extra on a training day')).toBe('200')
    // too little is raised to the least there is, as the buttons do
    await screen.type('Extra on a training day', '20')
    await screen.until(() => expect(days()?.extraKcal).toBe(50))
    expect(s.sent('food.me.update')).toHaveLength(1)
  })

  it('goes back to what is saved when a change does not get through', async () => {
    user.settings.dayTargets = { enabled: true, source: 'gym', weekdays: [1, 3, 5], extraKcal: 200 }
    await open()
    await screen.get('Increase Extra on a training day')
    s.online = false
    await screen.tap('Increase Extra on a training day')
    await screen.until(() => expect(screen.said()).toBe(OFFLINE))
    expect(await screen.value('Extra on a training day')).toBe('200')
    expect(days()?.extraKcal).toBe(200)
  })
})
