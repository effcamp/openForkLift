import { useStore } from '../store/useStore.ts'
import { exUnitPin, withExUnit, profileUnit } from '@forklift/core/ex-unit'
import { t } from '@forklift/core/i18n'
import { SelectRow } from '../components/ui.tsx'
import type { Exercise, State } from '@forklift/core/model'
import { S, update } from './shared.ts'

/* ============================ weight unit ============================ */
// An exercise's own weight unit (#657, core/ex-unit.ts): lb dumbbells next to kg plates. Per
// exercise, not per plan, so it writes straight to S.exUnit like the plate loading.
// `onChange` hears the old and the new state's unit, for a sheet that holds numbers in it.
export function ExUnitRow({ ex, onChange }: { ex: Exercise; onChange?: (before: State, after: State) => void }) {
  const st = useStore(s => s.S)
  const pin = exUnitPin(st, ex.id)
  const set = (v: string) => {
    const before = S()
    update(s => {
      s.exUnit = withExUnit(s.exUnit, ex.id, v || null)
    })
    onChange?.(before, S())
  }
  return (
    <>
      <div className="sect-b" style={{ marginBottom: 8 }}>
        <SelectRow
          icon="scale"
          iconTint="var(--acc)"
          title={t('Weight unit')}
          sheetTitle={t('Weight unit')}
          value={pin || ''}
          onChange={set}
          options={[
            { value: '', label: t('Profile default ({0})', profileUnit(st)) },
            { value: 'kg', label: 'kg' },
            { value: 'lb', label: 'lb' }
          ]}
        />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t(
          'For gyms that mix kg and lb. This exercise is shown and typed in it everywhere, plates and steps included. Totals in Stats stay in {0}.',
          profileUnit(st)
        )}
      </div>
    </>
  )
}
