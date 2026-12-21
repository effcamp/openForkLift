// The clock the food screens pick a meal by (mealFor in lib/food-day.ts), with the meal reminders this
// person has set.
import { useEffect, useState } from 'react'
import { todayISO } from '@forklift/core/format'
import { clockOf, dayOf } from '@forklift/core/time'
import { useStore } from '../store/useStore.ts'
import type { MealClock } from './food-day.ts'
import { foodRemindersOf } from './food-reminder-settings.ts'

export function mealClock(): MealClock {
  const now = Date.now()
  return { day: dayOf(now), time: clockOf(now), reminders: foodRemindersOf(useStore.getState().S).meals }
}

/**
 * The clock as a screen was opened. It stands while the screen is looked at, so the meal it names does
 * not change under a tap; coming back to the app, or a new day, starts over.
 */
export function useMealClock(): MealClock {
  const [opened, setOpened] = useState(mealClock)
  if (opened.day !== todayISO()) setOpened(mealClock())
  useEffect(() => {
    const back = () => {
      if (!document.hidden) setOpened(mealClock())
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [])
  return opened
}
