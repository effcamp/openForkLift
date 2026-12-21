// Whether this phone lets the supplement and meal reminders ring: the rows that say so and ask, on both
// screens that switch them on (FoodReminderSettings.tsx, MealReminderSettings.tsx).
import { useCallback, useEffect, useState } from 'react'
import { t } from '@forklift/core/i18n'
import { openAppSettings } from '../lib/app-settings.ts'
import { askExact, askNotify, notifyState, type NotifyState } from '../lib/food-reminders.ts'
import { Button, Row } from './ui.tsx'

export interface NotifyPermission {
  notify: NotifyState | null
  exact: boolean | null
  recheck: () => void
}

/** What the phone allows, asked again whenever the app comes back (from Android's settings, say). */
export function useNotifyPermission(): NotifyPermission {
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

/** Switching a reminder on asks for the permission once, as the workout reminder does. */
export async function askOnce({ notify, recheck }: NotifyPermission): Promise<void> {
  if (notify !== 'prompt') return
  await askNotify()
  recheck()
}

/** Notifications, and ringing on the minute. `missing`: only what is not allowed yet. */
export function PermissionRows({ permission, missing = false }: { permission: NotifyPermission; missing?: boolean }) {
  const { notify, exact, recheck } = permission
  if (notify == null) return null
  const ask = async () => {
    if (notify === 'denied') await openAppSettings()
    else await askNotify()
    recheck()
  }
  const subtitle =
    notify === 'granted'
      ? t('Allowed')
      : notify === 'denied'
        ? t('Turned off for ForkLift in Android settings')
        : notify === 'prompt'
          ? t('Not allowed yet')
          : t('Only in the Android app')
  return (
    <>
      {!(missing && notify === 'granted') && (
        <Row
          icon="bell"
          iconTint={notify === 'granted' ? 'var(--green)' : 'var(--red)'}
          title={t('Notifications')}
          subtitle={subtitle}
        >
          {notify === 'prompt' || notify === 'denied' ? (
            <Button size="sm" variant="tinted" onClick={() => void ask()}>
              {notify === 'denied' ? t('Open settings') : t('Allow')}
            </Button>
          ) : null}
        </Row>
      )}
      {notify === 'granted' && exact === false && (
        <Row
          icon="clock"
          iconTint="var(--orange)"
          title={t('Ring on the minute')}
          subtitle={t('Without it Android may ring up to an hour late')}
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
    </>
  )
}
