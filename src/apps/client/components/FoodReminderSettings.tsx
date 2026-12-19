// Settings, Reminders, Supplements and meals (lib/food-reminders.ts): a reminder at each supplement
// dose, breakfast, lunch and dinner each on or off at a time of its own, and whether the phone lets
// them ring at all. The phone app only: the reminders are phone notifications. The settings are in
// the profile, so every phone signed in shares them; what the phone allows is each phone's own.
import { useCallback, useEffect, useState } from 'react'
import { t } from '@forklift/core/i18n'
import { REMINDER_MEALS, type ReminderMeal } from '@forklift/core/food-reminders'
import { openAppSettings } from '../lib/app-settings.ts'
import { askExact, askNotify, notifyState, type NotifyState } from '../lib/food-reminders.ts'
import { setFoodReminders, useFoodReminders } from '../lib/food-reminder-settings.ts'
import { Button, Row, Section, Switch } from './ui.tsx'

const MEAL_NAME: Record<ReminderMeal, () => string> = {
  breakfast: () => t('Breakfast'),
  lunch: () => t('Lunch'),
  dinner: () => t('Dinner')
}

/** What the phone allows, asked again whenever the app comes back (from Android's settings, say). */
function usePermission(): { notify: NotifyState | null; exact: boolean | null; recheck: () => void } {
  const [state, setState] = useState<{ notify: NotifyState | null; exact: boolean | null }>({
    notify: null,
    exact: null
  })
  const recheck = useCallback(() => {
    notifyState().then(setState, () => setState({ notify: 'unsupported', exact: null }))
  }, [])
  useEffect(() => {
    recheck()
    const on = () => {
      if (document.visibilityState === 'visible') recheck()
    }
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [recheck])
  return { ...state, recheck }
}

function PermissionRow({ notify, ask }: { notify: NotifyState | null; ask: () => void }) {
  if (notify == null) return null
  const subtitle =
    notify === 'granted'
      ? t('Allowed')
      : notify === 'denied'
        ? t('Turned off for ForkLift in Android settings')
        : notify === 'prompt'
          ? t('Not allowed yet')
          : t('Only in the Android app')
  return (
    <Row
      icon="bell"
      iconTint={notify === 'granted' ? 'var(--green)' : 'var(--red)'}
      title={t('Notifications')}
      subtitle={subtitle}
    >
      {notify === 'prompt' || notify === 'denied' ? (
        <Button size="sm" variant="tinted" onClick={ask}>
          {notify === 'denied' ? t('Open settings') : t('Allow')}
        </Button>
      ) : null}
    </Row>
  )
}

export default function FoodReminderSettings() {
  const s = useFoodReminders()
  const { notify, exact, recheck } = usePermission()
  const ask = async () => {
    if (notify === 'denied') await openAppSettings()
    else await askNotify()
    recheck()
  }
  // Switching one on asks for the permission once, as the workout reminder does.
  const turnedOn = async () => {
    if (notify === 'prompt') {
      await askNotify()
      recheck()
    }
  }
  const setMeal = (id: ReminderMeal, change: Partial<{ on: boolean; time: string }>) =>
    setFoodReminders(x => ({ ...x, meals: { ...x.meals, [id]: { ...x.meals[id], ...change } } }))
  return (
    <Section
      title={t('Supplements and meals')}
      footer={t(
        'Supplements ring at each dose’s time, with Mark as taken. A meal rings only if nothing is logged in it yet; when the meal plan has something for it, Log it adds that. Times are on this phone’s clock.'
      )}
    >
      <PermissionRow notify={notify} ask={() => void ask()} />
      {notify === 'granted' && exact === false && (
        <Row
          icon="clock"
          iconTint="var(--orange)"
          title={t('Ring on the minute')}
          subtitle={t('Without it Android may ring a few minutes late')}
        >
          <Button
            size="sm"
            variant="tinted"
            onClick={() => {
              void askExact().then(recheck)
            }}
          >
            {t('Allow')}
          </Button>
        </Row>
      )}
      <Row icon="pill" iconTint="var(--purple)" title={t('Supplement reminders')}>
        <Switch
          checked={s.supplements}
          onChange={on => {
            setFoodReminders(x => ({ ...x, supplements: on }))
            if (on) void turnedOn()
          }}
          aria-label={t('Supplement reminders')}
        />
      </Row>
      {REMINDER_MEALS.map(id => {
        const m = s.meals[id]
        const name = MEAL_NAME[id]()
        return (
          <Row key={id} icon="apple" iconTint="var(--green)" title={t('{0} reminder', name)}>
            {m.on && (
              <input
                type="time"
                className="timef"
                value={m.time}
                aria-label={t('{0} reminder time', name)}
                onChange={e => e.target.value && setMeal(id, { time: e.target.value })}
              />
            )}
            <Switch
              checked={m.on}
              onChange={on => {
                setMeal(id, { on })
                if (on) void turnedOn()
              }}
              aria-label={t('{0} reminder', name)}
            />
          </Row>
        )
      })}
    </Section>
  )
}
