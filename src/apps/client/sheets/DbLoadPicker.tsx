import { t } from '@forklift/core/i18n'
import { Segmented } from '../components/ui.tsx'
import { isOneArm } from '@forklift/core/dumbbells'
import type { DbLoad, ExCfg, Exercise } from '@forklift/core/model'

// What a dumbbell or kettlebell weight means (issue #474, core/dumbbells.ts): as entered (the
// default, how every set before this was counted), one bell, or both together. `value` is the
// meaning in force and `onChange` stores a pick; the caller decides where (the routine's slot or
// the exercise's own default). The line under it says what the pick does to the numbers.
export function DbLoadPicker({
  ex,
  cfg,
  value,
  onChange
}: {
  ex: Exercise
  cfg?: Partial<ExCfg> | null
  value: DbLoad
  onChange: (v: DbLoad) => void
}) {
  const one = isOneArm({ ...(cfg || {}), id: ex.id })
  return (
    <>
      <Segmented
        className="seg-inline"
        value={value}
        onChange={onChange}
        options={[
          { value: 'as', label: t('As entered') },
          { value: 'each', label: t('Each') },
          { value: 'total', label: t('Both') }
        ]}
      />
      <div className="small dim" style={{ margin: '8px 0 18px' }}>
        {value === 'each'
          ? one
            ? t('The weight of the one you hold. One arm, so it counts once.')
            : t('The weight of one, so 20 means 20 in each hand. Volume counts both.')
          : value === 'total'
            ? t('Both together, so 40 means two 20s.')
            : t('Counted as you type it, the way it always was.')}
      </div>
    </>
  )
}
