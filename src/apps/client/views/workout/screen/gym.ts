// Which gym this session is at (#808): small in the header, one tap to switch, only with two gyms
// or more. A saved workout being edited shows where it was done and does not switch. Switching
// mid-session asks first, then moves the sets not done yet onto that gym's plates and dumbbells.
import { t } from '@forklift/core/i18n'
import { activeGym, gymLabel, gymsOf, reRoundOpenSets, switchGym } from '../../../lib/gym-inventory.ts'
import { confirmSheet, menuSheet } from '../../../sheets.tsx'
import type { Live } from '../types.ts'
import { liveState, toast, update } from './live.ts'
import type { Session } from './session.ts'

export const gymSwitchable = ({ S, A, editing }: Session) => !editing && !A.backfill && gymsOf(S).length > 1
/** The gym's name for the header, when there is one to show. */
export function gymShown(w: Session): string | null {
  if (w.editing) return w.A.gym?.name || null
  const now = gymSwitchable(w) ? activeGym(w.S) : null
  return now ? gymLabel(now) : null
}

const askSwitchGym = (g: { id: string }) => {
  if (g.id === activeGym(liveState())?.id) return
  confirmSheet({
    title: t('Switch to {0}?', gymLabel(g)),
    message: t('Sets you haven’t done yet move onto the plates, dumbbells and stacks there.'),
    confirmText: t('Switch'),
    onConfirm: () => {
      update((s: Live) => {
        if (switchGym(s, g.id)) reRoundOpenSets(s)
      })
      toast(t('Using {0} equipment', gymLabel(g)))
    }
  })
}

export const openGymMenu = () => {
  const S = liveState()
  const now = activeGym(S)
  menuSheet({
    title: t('Gym'),
    items: gymsOf(S).map(g => ({
      icon: 'house',
      label: gymLabel(g),
      on: g.id === now?.id,
      onClick: () => askSwitchGym(g)
    }))
  })
}
