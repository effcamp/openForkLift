import { useStore } from '../store/useStore.ts'
import { t } from '@forklift/core/i18n'
import { isCompoundEx, liftKindOf, withLiftKind } from '@forklift/core/lift-kind'
import { SelectRow } from '../components/ui.tsx'
import type { Exercise } from '@forklift/core/model'
import { update } from './shared.ts'

/* ============================ main lift or accessory ============================ */
// Which default rest the exercise takes, and whether "Auto for compounds" ramps it (#165,
// core/lift-kind.ts). Per exercise, not per plan, like the weight unit (ExUnitRow.tsx).
export function LiftKindRow({ ex }: { ex: Exercise }) {
  const st = useStore(s => s.S)
  return (
    <>
      <div className="sect-b" style={{ marginBottom: 8 }}>
        <SelectRow
          icon="dumbbell"
          iconTint="var(--acc)"
          title={t('Type of lift')}
          sheetTitle={t('Type of lift')}
          value={liftKindOf(st, ex.id) || ''}
          onChange={v =>
            update(s => {
              s.liftKind = withLiftKind(s.liftKind, ex.id, v || null)
            })
          }
          options={[
            { value: '', label: t('Default ({0})', isCompoundEx(ex.id) ? t('Main lift') : t('Accessory')) },
            { value: 'main', label: t('Main lift') },
            { value: 'accessory', label: t('Accessory') }
          ]}
        />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t('Main lifts rest longer and get the automatic warm-ups for compounds. Applies to this exercise everywhere.')}{' '}
        {t('When you are short on time, main lifts stop before failure. Left on default, only heavy bar lifts do.')}
      </div>
    </>
  )
}
