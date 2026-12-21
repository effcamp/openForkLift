import { useEffect, useState } from 'react'
import { t } from '@forklift/core/i18n'
import { fmtAgo, fmtNum } from '@forklift/core/format'
import { remoteAuth } from '../lib/api.ts'
import { healthStatus, openHealthConnect } from '../lib/health-sync.ts'
import { disableUpload, enableUpload, loadUpload, onUploadChange, uploadOn } from '../lib/health-upload.ts'
import type { UploadError, UploadStatus } from '../lib/health-upload.ts'
import { confirmSheet } from '../sheets.tsx'
import { useStore } from '../store/useStore.ts'
import { Row, Section, Switch } from './ui.tsx'

/* Settings → Integrations → Health Connect: everything it holds, to the user's own server (issue
   #412, lib/health-upload.ts). Off until turned on, and the question before that says what is sent,
   where it goes and what turning it off leaves behind. */

const ERRORS: Record<UploadError, string> = {
  permission: 'Health Connect lets ForkLift read nothing. Tap to allow it again',
  server: 'Your server refused the data. ForkLift tries again later',
  'server-old': 'Your server is older than this app. Update the server to use this.',
  'app-old': 'This app is older than your server. Update the app to go on.',
  failed: 'Health Connect did not give everything. ForkLift tries again later'
}

// "HeartRate" as "heart rate".
const typeName = (type: string) => type.replace(/([a-z])(?=[A-Z])/g, '$1 ').toLowerCase()

/** The paired server's name, as the question before the first upload says it. */
function serverName(): string {
  try {
    return new URL(remoteAuth()?.base ?? '').host
  } catch {
    return ''
  }
}

export function HealthUpload({ toast }: { toast: (text: string) => void }) {
  const user = useStore(s => s.user)
  const [there, setThere] = useState(false)
  const [u, setU] = useState<UploadStatus | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let gone = false
    const load = async () => {
      const [s, f] = await Promise.all([healthStatus(), loadUpload()])
      if (gone) return
      setThere(s.status === 'available')
      setU(f)
    }
    load().catch(() => {})
    const off = onUploadChange(f => {
      if (!gone) setU(f)
    })
    return () => {
      gone = true
      off()
    }
  }, [])
  if (!there || !u) return null
  const on = uploadOn(u, user)

  const turnOn = async () => {
    setBusy(true)
    const r = await enableUpload().catch(() => ({ ok: false, reason: null }))
    if (!r.ok) toast(r.reason === 'denied' ? t('Health Connect permission not granted') : t('Something went wrong'))
    setBusy(false)
  }
  const turnOff = async () => {
    setBusy(true)
    await disableUpload().catch(() => {})
    setBusy(false)
  }
  // Asked again; when Android no longer shows the question, Health Connect's own screen has it.
  const allowHistory = async () => {
    await turnOn()
    if ((await loadUpload()).history === false) await openHealthConnect().catch(() => {})
  }
  const ask = () => {
    if (!user) return toast(t('Connect to your server first'))
    confirmSheet({
      title: t('Send all Health Connect data?'),
      message: t(
        'ForkLift reads everything in Health Connect that you allow on the next screen, with its whole history: heart rate, sleep, steps, workouts, body measurements, food, cycle tracking and the rest. It sends a copy to your own server ({0}) and nowhere else, while the app is open. Routes of workouts and medical records are not sent. The copy is in that server’s database and its backups, not in your profile backup. You can turn it off at any time; what was sent stays on the server until you delete it there.',
        serverName()
      ),
      confirmText: t('Continue'),
      onConfirm: () => void turnOn()
    })
  }

  return (
    <Section title={t('Your server')} footer={footer(u, on)}>
      <Row
        icon="heart"
        iconTint="var(--red)"
        title={t('Send all Health Connect data to my server')}
        subtitle={t(
          'Everything you allow, with its history: heart rate, sleep, steps, workouts and the rest. To your own server and nowhere else.'
        )}
      >
        <Switch checked={on} disabled={busy} onChange={v => (v ? ask() : void turnOff())} />
      </Row>
      {on && u.history === false && (
        <Row
          icon="clock"
          iconTint="var(--orange)"
          title={t('Only the last 30 days')}
          subtitle={t('Allow “Access past data” to send everything before that too.')}
          accessory="chevron"
          onClick={() => void allowHistory()}
        />
      )}
      {on && u.error && (
        <Row
          icon="warning"
          iconTint="var(--orange)"
          title={t(ERRORS[u.error])}
          {...(u.error === 'permission' ? { accessory: 'chevron' as const, onClick: () => void turnOn() } : {})}
        />
      )}
    </Section>
  )
}

function footer(u: UploadStatus, on: boolean): string {
  if (!on)
    return u.sent
      ? t('Off: nothing is read for this or sent. What was sent before is still on your server.')
      : t('Off: nothing is read for this or sent.')
  return [
    u.sending
      ? t('Sending now: {0}. Keep the app open; if it stops, it goes on next time.', typeName(u.sending))
      : u.at
        ? t('Everything was sent ({0}).', fmtAgo(u.at))
        : t('Not everything is there yet. It goes on when the app is open and reaches your server.'),
    t('{0} records sent.', fmtNum(u.sent)),
    u.refused ? t('{0} were refused by the server.', fmtNum(u.refused)) : '',
    t('Turning it off stops the sending; what is on your server stays there.')
  ]
    .filter(Boolean)
    .join(' ')
}
