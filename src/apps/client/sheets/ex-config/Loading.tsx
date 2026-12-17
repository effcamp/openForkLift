import type { ExCfg } from '@forklift/core/model'
import { viewTarget, storedTarget } from '@forklift/core/ex-unit'
import { t } from '@forklift/core/i18n'
import { isBellEx, dbLoadFor, canHaveStack } from '@forklift/core/dumbbells'
import { DbLoadPicker } from '../DbLoadPicker.tsx'
import { ExUnitRow } from '../ExUnitRow.tsx'
import { GymSplitRow } from '../GymSplitRow.tsx'
import { BarWeightEditor } from '../PlateLoadingSheet.tsx'
import { StackEditor } from '../StackEditor.tsx'
import type { SectionProps } from './draft.ts'

// What a dumbbell weight means, for this routine's slot (cfg.dbLoad). Picking what the
// exercise already means drops the key, so the slot follows the exercise's default again.
function WeightMeans({ d }: SectionProps) {
  const { ex, c, setC, st } = d
  return (
    <>
      <h4 className="sec">{t('Weight means')}</h4>
      <DbLoadPicker
        ex={ex}
        cfg={c}
        value={dbLoadFor(st, { ...c, id: ex.id })}
        onChange={v => setC(x => ({ ...x, dbLoad: v === dbLoadFor(st, ex.id) ? undefined : v }))}
      />
    </>
  )
}

// How the weight is plate-loaded and what the bar weighs — per exercise, not per plan, so it
// writes straight to S.barWeights/S.loadKind.
function Plates({ d }: SectionProps) {
  const { ex, c, bw } = d
  return (
    <>
      <h4 className="sec">{t('Plate loading')}</h4>
      <BarWeightEditor ex={ex} cfg={c} extra={t('Applies to this exercise everywhere, not just this plan.')} />
      {canHaveStack(ex) && !bw && (
        <>
          <h4 className="sec">{t('Weight stack')}</h4>
          <StackEditor ex={ex} />
        </>
      )}
    </>
  )
}

/** What a weight means for this exercise: the bells, its unit, its gym, its plates or its stack. */
export function Loading({ d, seedStored }: SectionProps & { seedStored: ExCfg }) {
  const { ex, setC, bw, mode, cardio } = d
  return (
    <>
      {isBellEx(ex) && !bw && mode !== 'cardio' && <WeightMeans d={d} />}
      {/* What is typed above is held in the unit on screen; a switch converts it with the unit. */}
      {!cardio && (
        <>
          <h4 className="sec">{t('Weight unit')}</h4>
          <ExUnitRow
            ex={ex}
            onChange={(before, after) =>
              setC(x => viewTarget(after, ex.id, storedTarget(before, ex.id, x, seedStored)))
            }
          />
          <GymSplitRow ex={ex} />
        </>
      )}
      {mode === 'reps' && <Plates d={d} />}
    </>
  )
}
