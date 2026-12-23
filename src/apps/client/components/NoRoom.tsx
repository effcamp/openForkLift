import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { todayISO } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { Button } from './ui.tsx'

/* A browser that has no room for the save, or lets nothing be saved: the app stops there, since what is logged after
   that would be gone with the page. It goes on as soon as a save works again. Meanwhile the sync goes on behind it, so
   what was logged last still gets to the server. The phone never stops you: it says so in a line (SyncBanner.tsx). */
export default function NoRoom() {
  // The sign-in stays open: nothing is logged before it, and what makes the room may be the sync after it (before.ts).
  const stopped = useStore(s => s.unsaved && !!s.user)
  return stopped ? <Stopped /> : null
}

function Stopped() {
  const saveNow = useStore(s => s.saveNow)
  const inStep = useStore(s => !!s.user && s.sync.status === 'ok')
  const [tried, setTried] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // Nothing behind it can be used, by keyboard either.
  useEffect(() => {
    const others = [...(box.current?.parentElement?.children ?? [])].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== box.current && !el.inert
    )
    others.forEach(el => (el.inert = true))
    box.current?.focus()
    return () => others.forEach(el => (el.inert = false))
  }, [])
  const saveFile = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(useStore.getState().S)], { type: 'application/json' }))
    a.download = 'forklift-backup-' + todayISO() + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60000)
  }
  return (
    <div className="no-room" ref={box} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="no-room-h">
      <div>
        <h2 id="no-room-h">{t('This browser has no room left')}</h2>
        <p>
          {t(
            'ForkLift can save nothing more here, so it has stopped. Free up some space on this device, then try again.'
          )}
        </p>
        <p>
          {inStep
            ? t('Everything you logged is on your server.')
            : t('What you logged last is only on this page so far. Keep it open until it is saved.')}
        </p>
        <output>{tried && t('Still no room.')}</output>
        <Button
          variant="primary"
          onClick={() => {
            setTried(false)
            void saveNow().then(saved => setTried(!saved))
          }}
        >
          {t('Try again')}
        </Button>
        <Button onClick={saveFile}>{t('Save a backup file')}</Button>
      </div>
    </div>
  )
}
