'use client'
// On Today, in the Android app: one quiet card when the project site has a newer build. Tapping the
// "update available" notification lands straight on Settings, Updates.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { useApp } from './AppProvider'
import Icon from './Icon'
import { canUpdateInApp, checkUpdate, openedFromUpdateNotification, type UpdateState } from '@/lib/client/appUpdate'

export function UpdateCard() {
  const { t } = useApp()
  const router = useRouter()
  const [state, setState] = useState<UpdateState | null>(null)
  useEffect(() => {
    if (!canUpdateInApp()) return
    let gone = false
    void openedFromUpdateNotification().then((from) => {
      if (from && !gone) router.push('/settings/updates')
    })
    // quietly: no network, no card
    checkUpdate().then((s) => !gone && setState(s), () => {})
    return () => {
      gone = true
    }
  }, [router])
  if (!state?.available || !state.latest) return null
  return (
    <Link href="/settings/updates" className="card lrow tap" style={{ display: 'flex' }}>
      <span className="lrow-i"><Icon name="download" /></span>
      <span className="lrow-m">
        <span className="lrow-t">{t('update.cardTitle', { v: state.latest.version })}</span>
        <span className="lrow-s">{t('update.cardText')}</span>
      </span>
      <span className="lrow-c"><Icon name="chevronRight" /></span>
    </Link>
  )
}
