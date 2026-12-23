import { useFoodWaiting } from '../lib/food-waiting.ts'
import { useStore } from '../store/useStore.ts'
import { deviceRows } from '../lib/device-link-status.ts'
import { usePendingWaited } from './SyncBanner.tsx'
import { connectionView, useOnline } from './ServerSync.tsx'

// The links' rows and overall state, for the workout's link sign and the Devices sheet. The sync
// server is the only link: its row follows the store's sync status, so nothing is polled.
export function useDeviceLink() {
  const sync = useStore(s => s.sync)
  const food = useFoodWaiting(s => s.count)
  const online = useOnline()
  // a held sync waits for the user's answer, not for the network: nothing to give a grace to
  const waited = usePendingWaited(sync?.status) || sync?.status === 'held'
  const pending = !!sync?.pending
  // No server ('local'): no server row, so its words (and the sign-in check behind them) aren't needed.
  const view = sync && sync.status !== 'local' ? connectionView(sync, { online, food }) : null
  return deviceRows({ server: view && { ...view, waited, pending } })
}
