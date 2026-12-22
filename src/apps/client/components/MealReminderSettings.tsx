// Settings, Food, Meal reminders: breakfast, lunch and dinner each on or off at a time of its own, under
// the meals they are for and with the names those have there. The phone app only: the reminders are
// phone notifications (lib/food-reminders.ts). The settings are in the profile
// (lib/food-reminder-settings.ts), so every phone signed in shares them.
import { t } from '@forklift/core/i18n'
import type { ReminderMeal } from '@forklift/core/food-reminders'
import type { MealSlot } from '@forklift/core/food-prefs'
import { anyMealOn, reminderMeals } from '../lib/food-reminders.ts'
import { setFoodReminders, useFoodReminders } from '../lib/food-reminder-settings.ts'
import { PermissionRows, askOnce, useNotifyPermission } from './NotifyPermission.tsx'
import { Row, Section, Switch } from './ui.tsx'

/** `slots`: the diary's meals, as saved; without them (no connection) each meal by its usual name. */
export default function MealReminderSettings({ slots }: { slots?: MealSlot[] }) {
  const s = useFoodReminders()
  const permission = useNotifyPermission()
  const meals = reminderMeals(slots)
  if (!meals.length) return null
  const set = (id: ReminderMeal, change: Partial<{ on: boolean; time: string }>) =>
    setFoodReminders(x => ({ ...x, meals: { ...x.meals, [id]: { ...x.meals[id], ...change } } }))
  return (
    <Section
      title={t('Meal reminders')}
      footer={t(
        'A meal rings only while nothing is logged in it. Snooze on the reminder puts it off for 15, 30 or 60 minutes, and Log it adds what the meal plan has for it. Times are on this phone’s clock.'
      )}
    >
      {anyMealOn(s) && <PermissionRows permission={permission} missing />}
      {meals.map(({ id, name }) => {
        const m = s.meals[id]
        return (
          <Row key={id} icon="bell" iconTint="var(--green)" title={name}>
            <span className="lrow-end">
              <input
                type="time"
                className={m.on ? 'timef' : 'timef is-off'}
                value={m.time}
                aria-label={t('{0} reminder time', name)}
                onChange={e => e.target.value && set(id, { time: e.target.value })}
              />
              <Switch
                checked={m.on}
                onChange={on => {
                  set(id, { on })
                  if (on) void askOnce(permission)
                }}
                aria-label={t('{0} reminder', name)}
              />
            </span>
          </Row>
        )
      })}
    </Section>
  )
}
