import { useEffect, useState } from 'react'
import { t } from '@forklift/core/i18n'
import { downloadUpdate, lookOnOpen, updateNow, useAppUpdate, type AppUpdateState } from '../lib/app-update.ts'
import Icon from './Icon.tsx'
import { Button, Row } from './ui.tsx'

/** What the update is doing, in a few words. */
export function updateLine(s: AppUpdateState): string {
  if (s.step === 'installing') return t('Installing. ForkLift closes for a moment.')
  if (s.step === 'downloading') return t('Downloading… {0}%', String(Math.round(s.progress * 100)))
  if (s.step === 'checking') return t('Checking…')
  if (!s.release) return t('Up to date')
  return s.ready === s.release.version
    ? t('Version {0} is ready', s.release.version)
    : t('Version {0} is out', s.release.version)
}

// Closed for this version and until the app starts again: an update that waits is worth one line a
// start, not one on every visit to Home.
let closedFor: string | null = null

/* Home: an update that cannot go in by itself, because Android has not been asked yet whether
   ForkLift may install apps, or because it wants a tap for each. Everyone else never sees this. */
export default function UpdateCard() {
  const s = useAppUpdate()
  const [closed, setClosed] = useState(closedFor)
  if (!s.on || !s.release || !s.needsTap || closed === s.release.version) return null
  const { version } = s.release
  return (
    <div className="card update-card">
      <Icon name="download" />
      <span className="update-t">{updateLine(s)}</span>
      <Button size="sm" variant="tinted" disabled={s.step !== 'idle'} onClick={() => void updateNow()}>
        {t('Update')}
      </Button>
      <button
        type="button"
        className="conn-x"
        aria-label={t('Close')}
        onClick={() => {
          closedFor = version
          setClosed(version)
        }}
      >
        <Icon name="xmark" />
      </button>
    </div>
  )
}

/** Settings → About: what the update is doing. One tap downloads it, another installs it, so the app
    does not close on someone who only wanted to look. Installing gets a newer one first, if there is. */
export function UpdateRow() {
  const s = useAppUpdate()
  useEffect(lookOnOpen, [])
  if (!s.on) return null
  return (
    <>
      {s.server && <Row icon="globe" iconTint="var(--grey)" title={t('Your server')} value={'v' + s.server} />}
      <Row
        icon="download"
        iconTint="var(--green)"
        title={!s.release ? t('Check for updates') : s.ready ? t('Install update') : t('Download update')}
        subtitle={updateLine(s)}
        onClick={s.step === 'idle' ? () => void (s.ready ? updateNow() : downloadUpdate()) : undefined}
      />
    </>
  )
}
