'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import Icon from '@/components/Icon'

// A screen that failed to load, in the app's language. Offline that is almost always a screen
// this device has not opened before: say so, and point to what does work.
export default function ScreenError({ error, reset }: { error: Error; reset: () => void }) {
  const { t } = useApp()
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    console.error(error)
    const sync = () => setOffline(!navigator.onLine)
    sync()
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    return () => {
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
    }
  }, [error])
  return (
    <div className="empty" style={{ marginTop: '22vh' }}>
      <div className="meal-i" style={{ width: 52, height: 52, margin: '0 auto 14px', fontSize: '1.625rem' }}>
        <Icon name={offline ? 'cloudSlash' : 'warning'} />
      </div>
      <b style={{ fontSize: '1.25rem' }}>{t(offline ? 'error.screen.offlineTitle' : 'error.screen.title')}</b>
      <div className="small" style={{ maxWidth: 300, margin: '6px auto 0' }}>{t(offline ? 'error.screen.offlineBody' : 'error.screen.body')}</div>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 18 }}>
        <button className="btn sm" onClick={() => (offline ? reset() : window.location.reload())}>
          <Icon name="repeat" /> {t('common.retry')}
        </button>
        <Link href="/" className="btn primary sm">
          <Icon name="house" /> {t('error.screen.today')}
        </Link>
      </div>
    </div>
  )
}
