'use client'
// A small pill at the top while offline or while offline writes are still on their way.
import { useSyncExternalStore } from 'react'
import Icon from './Icon'
import { useApp } from './AppProvider'
import { useOnline } from '@/lib/client/api'
import { flush, outboxSnapshot, subscribeOutbox } from '@/lib/client/outbox'

const idle = { pending: 0, syncing: false, error: null }

export function OfflineBanner() {
  const { t } = useApp()
  const online = useOnline()
  const box = useSyncExternalStore(subscribeOutbox, outboxSnapshot, () => idle)
  if (online && !box.pending) return null
  const text = !online
    ? box.pending
      ? t('sync.offlineWaiting', { n: box.pending })
      : t('common.offline')
    : box.syncing
      ? t('sync.syncing', { n: box.pending })
      : t('sync.waiting', { n: box.pending })
  return (
    <div className="sync-pill-wrap" role="status" aria-live="polite">
      <button className={'sync-pill' + (online ? ' on' : '')} onClick={() => online && void flush(true)} disabled={!online || box.syncing}>
        <Icon name={online ? 'arrowsCycle' : 'cloudSlash'} />
        <span>{text}</span>
      </button>
    </div>
  )
}
