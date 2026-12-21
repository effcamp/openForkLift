// Settings, Reminders, Supplements and meals (lib/food-reminders.ts): whether the phone lets them ring at
// all, a reminder at each supplement dose, and the way to the meal reminders, which are set beside the
// meals in Settings, Food (MealReminderSettings.tsx). The phone app only: the reminders are phone
// notifications. The settings are in the profile, so every phone signed in shares them; what the phone
// allows is each phone's own.
import { useNavigate } from 'react-router-dom'
import { fmtClockTime } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { reminderMeals } from '../lib/food-reminders.ts'
import { setFoodReminders, useFoodReminders } from '../lib/food-reminder-settings.ts'
import { useFoodUser } from '../lib/food-queries.ts'
import { PermissionRows, askOnce, useNotifyPermission } from './NotifyPermission.tsx'
import { Row, Section, Switch } from './ui.tsx'

export default function FoodReminderSettings() {
  const nav = useNavigate()
  const s = useFoodReminders()
  const permission = useNotifyPermission()
  const on = reminderMeals(useFoodUser()?.settings.mealSlots).filter(m => s.meals[m.id].on)
  return (
    <Section
      title={t('Supplements and meals')}
      footer={t('Supplements ring at each dose’s time, with Take. Times are on this phone’s clock.')}
    >
      <PermissionRows permission={permission} />
      <Row icon="pill" iconTint="var(--purple)" title={t('Supplement reminders')}>
        <Switch
          checked={s.supplements}
          onChange={v => {
            setFoodReminders(x => ({ ...x, supplements: v }))
            if (v) void askOnce(permission)
          }}
          aria-label={t('Supplement reminders')}
        />
      </Row>
      <Row
        icon="apple"
        iconTint="var(--green)"
        title={t('Meal reminders')}
        subtitle={on.length ? on.map(m => `${m.name} ${fmtClockTime(s.meals[m.id].time)}`).join(' · ') : t('Off')}
        accessory="chevron"
        onClick={() => void nav('/settings/food')}
      />
    </Section>
  )
}
