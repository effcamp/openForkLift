import { t } from '@forklift/core/i18n'
import { MAX_BW_SETS } from '@forklift/core/progression'
import Stepper from '../../components/Stepper.ts'
import { weightlessOf } from '../ProgressionFields.tsx'
import type { SectionProps } from './draft.ts'

// The rep ceiling only means something when there is no load to add instead.
function RepCeiling({ d }: SectionProps) {
  const { c, setC } = d
  return (
    <>
      <div className="row cfgrow" style={{ marginBottom: 18 }}>
        <Stepper
          label={t('Top of the range')}
          value={c.repsMax || 0}
          step={1}
          decimal={false}
          onChange={v => setC(x => ({ ...x, repsMax: v }))}
        />
      </div>
      <div className="small dim" style={{ marginTop: -10, marginBottom: 18 }}>
        {(c.repsMax ?? 0) > 0
          ? t(
              'Reps climb to {0}, then a set is added and the reps start over. At {1} sets it asks you to add weight instead.',
              c.repsMax,
              MAX_BW_SETS
            )
          : t('Reps climb by one whenever every set was clean. Set a ceiling to add sets instead of reps forever.')}
      </div>
    </>
  )
}

// A stepper is too wide to sit in a list row next to a label — it squeezes the text to one word per
// line — so added weight gets the same full-width treatment as sets and reps, with its explanation
// underneath.
/** Bodyweight work: the weight hung on it, or how far its reps climb without any. */
export function AddedWeight({ d }: SectionProps) {
  const { c, setC, st, mode, bw } = d
  return (
    <>
      <div className="row cfgrow" style={{ marginBottom: 8 }}>
        <Stepper
          label={t('Added ({0})', st.unit)}
          value={c.weight || 0}
          step={2.5}
          onChange={v => setC(x => ({ ...x, weight: v }))}
        />
      </div>
      <div className="small dim" style={{ marginBottom: 18 }}>
        {t('For dips or pull-ups with a belt. Progression then follows the weight.')}
      </div>
      {weightlessOf(c, mode, bw) && <RepCeiling d={d} />}
    </>
  )
}
