// @vitest-environment happy-dom
// The reminder settings in the profile (lib/food-reminder-settings.ts): the defaults for what a profile
// lacks, and the one move of the settings a phone kept on its own before they were synced.
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it } from 'vitest'
import { useStore } from '../store/useStore.ts'
import { DEFAULT_FOOD_REMINDERS } from '@forklift/core/food-reminders'
import {
  foodRemindersOf,
  LEGACY_KEY,
  moveLegacyFoodReminders,
  saveFoodReminders,
  useFoodReminders
} from './food-reminder-settings.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

interface Profile {
  foodReminders?: unknown
}
const store = (S: Profile) => ({
  S,
  writes: 0,
  update(fn: (s: Profile) => void) {
    this.writes++
    fn(S)
  }
})
const storage = (init: Record<string, string>) => {
  const kept = new Map(Object.entries(init))
  return { kept, getItem: (k: string) => kept.get(k) ?? null, removeItem: (k: string) => void kept.delete(k) }
}
const mine = {
  supplements: false,
  meals: {
    breakfast: { on: true, time: '07:15' },
    lunch: { on: false, time: '13:00' },
    dinner: { on: true, time: '20:00' }
  }
}

describe('reminder settings in the profile', () => {
  it('a profile without them, or with something unreadable, has the defaults', () => {
    expect(foodRemindersOf({})).toEqual(DEFAULT_FOOD_REMINDERS)
    expect(foodRemindersOf(null)).toEqual(DEFAULT_FOOD_REMINDERS)
    expect(foodRemindersOf({ foodReminders: 'on' })).toEqual(DEFAULT_FOOD_REMINDERS)
    expect(foodRemindersOf({ foodReminders: { meals: { lunch: { on: true, time: '9am' } } } })).toEqual({
      ...DEFAULT_FOOD_REMINDERS,
      meals: { ...DEFAULT_FOOD_REMINDERS.meals, lunch: { on: true, time: '13:00' } }
    })
  })
  it('a part a newer version adds, or leaves out, keeps the rest as it is', () => {
    const S = { foodReminders: { supplements: false, snooze: 10 } }
    expect(foodRemindersOf(S).supplements).toBe(false)
    expect(foodRemindersOf(S).meals).toEqual(DEFAULT_FOOD_REMINDERS.meals)
  })
  it('a change writes the whole settings into the profile', () => {
    const s = store({})
    saveFoodReminders(s.S, s.update.bind(s), x => ({
      ...x,
      meals: { ...x.meals, dinner: { on: true, time: '19:30' } }
    }))
    expect(s.S.foodReminders).toEqual({
      ...DEFAULT_FOOD_REMINDERS,
      meals: { ...DEFAULT_FOOD_REMINDERS.meals, dinner: { on: true, time: '19:30' } }
    })
  })
})

describe('moving the settings a phone kept on its own', () => {
  it('a profile without settings takes the phone’s, once', () => {
    const s = store({})
    const st = storage({ [LEGACY_KEY]: JSON.stringify(mine) })
    expect(moveLegacyFoodReminders(s.S, s.update.bind(s), st)).toBe('copied')
    expect(s.S.foodReminders).toEqual(mine)
    expect(st.kept.has(LEGACY_KEY)).toBe(false)
    // the next start finds nothing to move, and writes nothing
    expect(moveLegacyFoodReminders(s.S, s.update.bind(s), st)).toBe('none')
    expect(s.writes).toBe(1)
  })
  it('a profile with settings of its own keeps them, and the phone’s copy is dropped', () => {
    const theirs = { supplements: true, meals: { lunch: { on: true, time: '12:00' } } }
    const s = store({ foodReminders: theirs })
    const st = storage({ [LEGACY_KEY]: JSON.stringify(mine) })
    expect(moveLegacyFoodReminders(s.S, s.update.bind(s), st)).toBe('dropped')
    expect(s.S.foodReminders).toBe(theirs)
    expect(s.writes).toBe(0)
    expect(st.kept.has(LEGACY_KEY)).toBe(false)
  })
  it('a copy that is not JSON is dropped without writing', () => {
    const s = store({})
    const st = storage({ [LEGACY_KEY]: '{oops' })
    expect(moveLegacyFoodReminders(s.S, s.update.bind(s), st)).toBe('dropped')
    expect(s.S.foodReminders).toBeUndefined()
    expect(st.kept.has(LEGACY_KEY)).toBe(false)
  })
  it('a copy with only part of the settings fills in the defaults', () => {
    const s = store({})
    const st = storage({ [LEGACY_KEY]: JSON.stringify({ meals: { dinner: { on: true, time: '21:30' } } }) })
    expect(moveLegacyFoodReminders(s.S, s.update.bind(s), st)).toBe('copied')
    expect(s.S.foodReminders).toEqual({
      ...DEFAULT_FOOD_REMINDERS,
      meals: { ...DEFAULT_FOOD_REMINDERS.meals, dinner: { on: true, time: '21:30' } }
    })
  })
  it('nothing kept, or storage blocked: nothing happens', () => {
    const s = store({})
    expect(moveLegacyFoodReminders(s.S, s.update.bind(s), storage({}))).toBe('none')
    const blocked = {
      getItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {}
    }
    expect(moveLegacyFoodReminders(s.S, s.update.bind(s), blocked)).toBe('none')
    expect(s.writes).toBe(0)
  })
})

describe('the settings a screen reads', () => {
  it('stay the same object until they change, so the reminders are handed over again only then', async () => {
    const seen: unknown[] = []
    function Probe() {
      seen.push(useFoodReminders())
      return null
    }
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () => root.render(createElement(Probe)))
    const first = seen.at(-1)
    expect(first).toEqual(DEFAULT_FOOD_REMINDERS)
    // a pull that brings the same settings again, and another setting changing: the same object
    await act(async () =>
      useStore.setState(s => ({ S: { ...s.S, foodReminders: { supplements: true }, sound: false } }))
    )
    expect(seen.at(-1)).toBe(first)
    // settings changed on another device: a new object
    await act(async () => useStore.setState(s => ({ S: { ...s.S, foodReminders: { supplements: false } } })))
    expect(seen.at(-1)).not.toBe(first)
    expect((seen.at(-1) as { supplements: boolean }).supplements).toBe(false)
    act(() => root.unmount())
  })
})
