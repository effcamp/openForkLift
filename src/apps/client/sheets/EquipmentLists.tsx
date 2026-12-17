import { useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { profileUnit } from '@forklift/core/ex-unit'
import { activeGym, gymsOf, gymLabel, copyInventory, gymHasStack } from '../lib/gym-inventory.ts'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { Segmented } from '../components/ui.tsx'
import type { EquipProfile } from '@forklift/core/model'
import { confirmSheet } from './ConfirmSheet.tsx'
import { menuSheet } from './MenuSheet.tsx'
import { update, toast } from './shared.ts'

// Plates, dumbbells and bars are kept per unit. With an exercise in the other unit (#657, core/ex-unit.ts)
// that unit's list is the one its rows load from, so the editor offers both: `[st, unit, switcher]`,
// `st` read as that unit, and the switch only while some exercise uses the other one.
export function useListUnit() {
  const live = useStore(s => s.S)
  const home = profileUnit(live)
  const [unit, setUnit] = useState(home)
  const other = Object.values(live.exUnit || {}).some(v => (v?.unit === 'kg' || v?.unit === 'lb') && v.unit !== home)
  const switcher =
    other || unit !== home ? (
      <Segmented
        className="seg-inline"
        value={unit}
        onChange={setUnit}
        options={[
          { value: 'kg', label: 'kg' },
          { value: 'lb', label: 'lb' }
        ]}
      />
    ) : null
  return [unit === home ? live : { ...live, unit }, unit, switcher] as const
}

// Which gym a list belongs to (#808, lib/gym-inventory.ts), and "Copy from" another gym's. Shown
// only with gyms set up; without them the lists are simply yours. `exId` narrows the copy to that
// exercise's machine stack, offered only from a gym that has one.
export function GymOfList({ kind, exId = null }: { kind: string; exId?: string | null }) {
  const S = useStore(s => s.S)
  const gym = activeGym(S)
  if (!gym) return null
  const others = gymsOf(S).filter(p => p.id !== gym.id && (exId == null || gymHasStack(S, p.id, exId)))
  const copy = (from: EquipProfile) =>
    confirmSheet({
      title: t('Copy from {0}?', gymLabel(from)),
      message: t('This replaces the list at {0}.', gymLabel(gym)),
      confirmText: t('Copy'),
      onConfirm: () => {
        update(s => {
          copyInventory(s, from.id, kind, { exId })
        })
        toast(t('Copied from {0}', gymLabel(from)))
      }
    })
  const pick = () =>
    others.length === 1
      ? copy(others[0]!)
      : menuSheet({
          title: t('Copy from'),
          items: others.map(o => ({ icon: 'house', label: gymLabel(o), onClick: () => copy(o) }))
        })
  return (
    <div className="row between gym-of-list" style={{ gap: 8, marginBottom: 10 }}>
      <span className="small muted">
        <Icon name="house" /> {t('At {0}', gymLabel(gym))}
      </span>
      {others.length > 0 && (
        <button type="button" className="chip nocap" onClick={pick}>
          {others.length === 1 ? t('Copy from {0}', gymLabel(others[0])) : t('Copy from')}
        </button>
      )}
    </div>
  )
}
