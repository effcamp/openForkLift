import { useState } from 'react'
import { towardsTarget } from '@forklift/core/bodyweight'
import { fmtNum } from '@forklift/core/format'
import { lastBW } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import { Button } from '../components/ui.tsx'
import { WeightInput, bwTooHeavy } from './WeightInput.tsx'
import { S, toast, update, ui } from './shared.ts'

/* ============================ target weight ============================ */
export function bwDeltaColor(delta: number | null | undefined, currentW: number | null) {
  if (!delta) return 'var(--label-2)'
  const closer = towardsTarget(delta, currentW, S().targetW)
  if (closer === null) return 'var(--label)'
  return closer ? 'var(--acc-ink)' : 'var(--red-ink)'
}
function GoalSheet({ close }: { close: () => void }) {
  const st = S()
  const bw = lastBW(st)
  const [v, setV] = useState<number>(st.targetW || (bw ? bw.w! : 70))
  return (
    <>
      <h3>{t('Target weight')}</h3>
      <div className="muted small">
        {t(
          'Your goal is drawn as a line through the weight charts, and gains/losses are colored by whether they move toward it.'
        )}
      </div>
      <WeightInput value={v} setValue={setV} unit={st.unit} />
      <div style={{ height: 14 }} />
      <Button
        variant="primary"
        onClick={() => {
          const n = Math.round((v || 0) * 10) / 10
          if (!n || n <= 0) {
            toast(t('Enter a valid weight'))
            return
          }
          if (bwTooHeavy(n, st.unit)) return
          update(s => {
            s.targetW = n
          })
          close()
          const b = lastBW(S())
          toast(
            t('Goal set: {0}', fmtNum(n) + ' ' + st.unit) +
              (b ? ' (' + t('{0} to go', fmtNum(Math.abs(n - b.w!))) + ')' : '')
          )
        }}
      >
        {t('Save goal')}
      </Button>
      {st.targetW && (
        <>
          <div style={{ height: 8 }} />
          <Button
            variant="danger"
            onClick={() => {
              update(s => {
                s.targetW = null
              })
              close()
              toast(t('Goal removed'))
            }}
          >
            {t('Remove goal')}
          </Button>
        </>
      )}
    </>
  )
}
export const goalSheet = () => ui().openSheet(close => <GoalSheet close={close} />)
