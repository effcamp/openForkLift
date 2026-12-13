'use client'
import Icon from '@/components/Icon'
import { PublicShell, useBrowserT } from '../PublicShell'

export default function OfflinePage() {
  const t = useBrowserT()
  return (
    <PublicShell title={t('common.offlineShort')}>
      <div className="empty">
        <Icon name="cloudSlash" />
        <b>{t('common.offline')}</b>
        <button className="btn tinted sm mt-4" onClick={() => location.reload()}>{t('common.retry')}</button>
      </div>
    </PublicShell>
  )
}
