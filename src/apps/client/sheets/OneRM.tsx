import { useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { exView } from '@forklift/core/ex-unit'
import { fmtDate, fmtNum, fmtWeight } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import Stepper from '../components/Stepper.ts'
import { estimate1RM, best1RM, REP_CAP, formulaOf, FORMULA_NAMES, type Formula } from '@forklift/core/onerm'
import type { Exercise } from '@forklift/core/model'

/* ============================ exercise detail ============================ */
// Estimated 1RM for one exercise (issue #18): what the log already implies, plus a calculator
// for a set you have not done — so the number is reachable before there is any history.
export function OneRM({ ex }: { ex: Exercise }) {
  const st = exView(
    useStore(s => s.S),
    ex.id
  )
  const best = best1RM(st, ex.id)
  const [w, setW] = useState<number>(best ? best.w : (st.exWeights?.[ex.id] || {}).w || 20)
  const [r, setR] = useState(best ? best.r : 5)
  const est = estimate1RM(w, r, formulaOf(st))
  return (
    <>
      <h4 className="sec">{t('Estimated 1RM')}</h4>
      {best && (
        <div className="small" style={{ marginBottom: 8 }}>
          {t('From your log:')}{' '}
          <b className="accent">
            {fmtNum(best.est)} {st.unit}
          </b>
          <span className="dim">
            {' '}
            · {t('{0} × {1} on {2}', fmtWeight(best.w, st.unit), best.r, fmtDate(best.d, true))}
          </span>
        </div>
      )}
      <div className="row cfgrow" style={{ marginBottom: 10 }}>
        <Stepper label={t('Weight ({0})', st.unit)} of={t('Estimated 1RM')} value={w} step={2.5} onChange={setW} />
        <Stepper label={t('Reps')} of={t('Estimated 1RM')} value={r} step={1} decimal={false} onChange={setR} />
      </div>
      <div className="row between" style={{ marginBottom: 4 }}>
        <span className="muted small">{t('Estimate')}</span>
        <b className="accent" style={{ fontSize: 'var(--fs-title3)' }}>
          {est === null ? '–' : fmtNum(est) + ' ' + st.unit}
        </b>
      </div>
      <div className="small dim">
        {est === null
          ? t('Enter a weight and 1–{0} reps. Beyond that it’s basically guesswork.', REP_CAP)
          : formulaOf(st) === 'weighted'
            ? t('A blend of seven formulas: calculated from one set, not a tested max.')
            : t('{0} formula: calculated from one set, not a tested max.', FORMULA_NAMES[formulaOf(st) as Formula])}
      </div>
    </>
  )
}
