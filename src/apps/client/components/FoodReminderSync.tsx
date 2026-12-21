// Keeps the phone's supplement and meal reminders (lib/food-reminders.ts) in step with the stack, the
// diary, the meal plan and the settings: it reads them as the food screens do, and hands the
// reminders over again whenever any of them changes (a dose taken, a meal logged, a schedule edited,
// the settings changed here or arriving from another device) and when the day does (lib/today.ts).
// Nothing on the web; nothing rendered.
//
// What it cannot read (offline, the server down) keeps what the phone has: it only hands over once
// every answer it needs is there, and takes the reminders back only when they are switched off or
// the phone is no longer paired with a server (signed out: no token).
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { addDays } from '@forklift/core/time'
import { useStore } from '../store/useStore.ts'
import { useFood } from '../store/useFood.ts'
import { trpc } from '../lib/query.ts'
import { dayQuery, userQuery } from '../lib/food-queries.ts'
import { withPending } from '../lib/food-outbox.ts'
import { remoteAuth } from '../lib/api.ts'
import { useToday } from '../lib/today.ts'
import { anyMealOn, armFoodReminders, clearFoodReminders, foodReminders } from '../lib/food-reminders.ts'
import { moveLegacyFoodReminders, useFoodReminders } from '../lib/food-reminder-settings.ts'

export default function FoodReminderSync() {
  // Once the app has started: before that the profile (these settings) and the pairing the reminders
  // are handed over with (remoteAuth) are not read yet.
  const booted = useStore(s => s.ready)
  const signedIn = useStore(s => !!s.user)
  const settings = useFoodReminders()
  // Settings this phone kept on its own before they were synced go into the profile, once it is loaded.
  useEffect(() => {
    if (booted) moveLegacyFoodReminders(useStore.getState().S, useStore.getState().update, localStorage)
  }, [booted])
  const outbox = useFood(s => s.outbox)
  const today = useToday()
  const doses = booted && signedIn && settings.supplements
  const meals = booted && signedIn && anyMealOn(settings)
  const user = useQuery({ ...userQuery(), enabled: booted && signedIn })
  const stack = useQuery(trpc.food.stack.list.queryOptions({ date: today }, { enabled: doses, select: r => r.items }))
  const saved = useQuery(trpc.food.savedMeals.list.queryOptions(undefined, { enabled: meals, select: r => r.items }))
  const day = useQuery({ ...dayQuery(today), enabled: meals })
  // Not waited for: it only says that a meal snoozed past midnight is logged.
  const before = addDays(today, -1)
  const yesterday = useQuery({ ...dayQuery(before), enabled: meals })
  const off = !settings.supplements && !anyMealOn(settings)
  const ready = !off && !!user.data && (!doses || !!stack.data) && (!meals || (!!saved.data && !!day.data))

  useEffect(() => {
    let id: ReturnType<typeof setTimeout> | undefined
    if (off || (booted && !signedIn && !remoteAuth())) void clearFoodReminders()
    else if (ready && user.data) {
      const settingsOf = user.data.settings
      // A moment's wait: a tap that changes several of these at once hands over once.
      id = setTimeout(() => {
        void armFoodReminders(
          foodReminders({
            settings,
            today,
            stack: doses ? (stack.data ?? null) : null,
            meals: settingsOf.mealSlots ?? day.data?.meals ?? [],
            mealPlan: settingsOf.mealPlan ?? [],
            savedMeals: saved.data ?? [],
            day: meals ? withPending(day.data ?? null, outbox, today) : null,
            yesterday: meals ? withPending(yesterday.data ?? null, outbox, before) : null
          })
        )
      }, 400)
    }
    return () => clearTimeout(id)
  }, [
    off,
    booted,
    signedIn,
    ready,
    settings,
    today,
    before,
    doses,
    meals,
    user.data,
    stack.data,
    saved.data,
    day.data,
    yesterday.data,
    outbox
  ])
  return null
}
