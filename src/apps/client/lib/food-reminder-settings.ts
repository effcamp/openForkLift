// The settings of the supplement and meal reminders (Settings, Reminders, Supplements and meals). They
// are kept in the profile (S.foodReminders), so they reach every phone signed in to the same server,
// and a new phone starts with them. A missing field, or any missing part of it, means the default
// (core/food-reminders.ts cleanFoodReminders), so a profile from before has supplements on and every
// meal off.
//
// What stays on each phone: whether Android lets ForkLift notify and ring on the minute (asked
// live, lib/food-reminders.ts notifyState), and what that phone has rung or still has to send
// (FoodReminders.java).
//
// Until the settings were synced, each phone kept its own (localStorage, LEGACY_KEY). A phone with
// such a copy moves it into the profile once, if the profile has none yet, and then drops it: from
// then on the profile is the only truth.
import { useMemo } from 'react'
import * as z from 'zod/mini'
import { cleanFoodReminders, type FoodReminderSettings } from '@forklift/core/food-reminders'
import { useStore } from '../store/useStore.ts'
import { parseAs } from './stored.ts'

/** Where a phone kept its own settings before they were synced. */
export const LEGACY_KEY = 'forklift_food_reminders'

interface Profile {
  foodReminders?: unknown
}
type Update = (fn: (s: Profile) => void) => void
type Change = (s: FoodReminderSettings) => FoodReminderSettings

/** The profile's settings, with the defaults for anything it lacks. */
export const foodRemindersOf = (S: Profile | null | undefined): FoodReminderSettings =>
  cleanFoodReminders(S?.foodReminders)

/** The settings, for a screen. The same object until what they mean changes, so effects run only then. */
export function useFoodReminders(): FoodReminderSettings {
  const kept = useStore(s => JSON.stringify(foodRemindersOf(s.S)))
  return useMemo(() => JSON.parse(kept) as FoodReminderSettings, [kept])
}

/** Changes the settings in the profile, which pushes them to the server like any setting. */
export function saveFoodReminders(S: Profile, update: Update, change: Change): void {
  const next = cleanFoodReminders(change(foodRemindersOf(S)))
  update(s => {
    s.foodReminders = next
  })
}

/** saveFoodReminders on the app's own profile. */
export function setFoodReminders(change: Change): void {
  const { S, update } = useStore.getState()
  saveFoodReminders(S, update, change)
}

/**
 * Moves the settings a phone kept on its own into the profile, once. Run when the app has started
 * (App.tsx), so the profile is the server's. The profile keeps its own settings if it has any.
 * Answers what happened, for the tests: 'copied', 'dropped' (the profile had its own, or the copy
 * could not be read) or 'none'.
 */
export function moveLegacyFoodReminders(
  S: Profile,
  update: Update,
  storage: Pick<Storage, 'getItem' | 'removeItem'>
): 'copied' | 'dropped' | 'none' {
  let kept: string | null
  try {
    kept = storage.getItem(LEGACY_KEY)
  } catch {
    return 'none'
  }
  if (kept === null) return 'none'
  const value = parseAs(z.unknown(), kept)
  const copy = S.foodReminders == null && value !== null
  if (copy) {
    const next = cleanFoodReminders(value)
    update(s => {
      s.foodReminders = next
    })
  }
  try {
    storage.removeItem(LEGACY_KEY)
  } catch {
    /* storage blocked: the profile has settings now, so the next start drops it */
  }
  return copy ? 'copied' : 'dropped'
}
