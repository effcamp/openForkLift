// The day's supplements on the diary day (nutrition's Today card; root docs/WAVE3.md step 3,
// area 5): the doses the stack's schedule has due, by time of day, each taken with one tap, a
// time's open doses all at once. The stack itself is on its own screen (views/Supplements.tsx).
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useUI } from '../store/useUI.js'
import { useSupplements, stackState } from '../store/useSupplements.ts'
import { t } from '../lib/i18n.ts'
import { fmtNum } from '../lib/format.ts'
import { doseCount, dosesByTime, dueDoses, type Dose } from '../lib/supplements.ts'
import { servingUnitLabel } from '../lib/supplement-labels.ts'
import Icon from './Icon.tsx'
import { Button } from './ui.tsx'
import type { Intake, Supplement } from '../types/food.ts'

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)

/** "2 × 1 capsule", "1 × 5 g". */
export function doseText(servings: number, s: Pick<Supplement, 'servingQuantity' | 'servingUnit'>): string {
  return `${fmtNum(servings)} × ${fmtNum(s.servingQuantity)} ${servingUnitLabel(s.servingUnit, s.servingQuantity)}`
}

/** Says a dose was taken, with Undo; a dose taken already says so. */
export async function takeWithToast(run: () => Promise<Intake>): Promise<void> {
  try {
    const intake = await run()
    toast(t('Marked as taken'), {
      action: t('Undo'),
      onAction: () => {
        useSupplements
          .getState()
          .untake(intake)
          .catch(e => toast((e as Error).message))
      }
    })
  } catch (e) {
    toast((e as { code?: string }).code === 'already_taken' ? t('Already taken for this time') : (e as Error).message)
  }
}

function DoseRow({ d, date }: { d: Dose; date: string }) {
  const take = () => takeWithToast(() => useSupplements.getState().take(d.item, date, d.time, d.servings))
  return (
    <div className="lrow food-dose">
      <span className="lrow-m">
        <span className="lrow-t">{d.item.supplement.name}</span>
        <span className="lrow-s">{doseText(d.servings, d.item.supplement)}</span>
      </span>
      {d.taken ? (
        <span className="food-taken">
          <Icon name="check" />
          {t('Dose taken')}
        </span>
      ) : (
        <Button size="xs" variant="tinted" onClick={take}>
          {t('Take')}
        </Button>
      )}
    </div>
  )
}

export function SupplementsToday({ date }: { date: string }) {
  const nav = useNavigate()
  const { items } = useSupplements(stackState(date))
  const load = useSupplements(s => s.load)
  useEffect(() => {
    load(date)
  }, [date, load])
  if (!items) return null
  const open = () => nav(`/food/supplements?date=${date}`)

  if (!items.length)
    return (
      <button type="button" className="card lrow tap food-supp-empty" onClick={open}>
        <Icon name="pill" />
        <span className="lrow-m">
          <b>{t('Supplements')}</b>
          <span className="muted small">{t('Keep track of what you take')}</span>
        </span>
        <Icon name="chevronRight" />
      </button>
    )

  const groups = dosesByTime(dueDoses(items))
  const count = doseCount(items)
  const takeAll = async (list: Dose[]) => {
    try {
      const n = await useSupplements.getState().takeAll(list, date)
      toast(t('{0} supplements taken', fmtNum(n)))
    } catch (e) {
      toast((e as Error).message)
    }
  }
  return (
    <section className="sect food-meal food-supps" aria-label={t('Supplements')}>
      <div className="food-meal-h">
        <h2 className="sect-t">{t('Supplements')}</h2>
        {count.due > 0 && (
          <span className="muted small">{t('{0} of {1} taken', fmtNum(count.taken), fmtNum(count.due))}</span>
        )}
        <button type="button" className="iconbtn" aria-label={t('Your supplements')} onClick={open}>
          <Icon name="chevronRight" />
        </button>
      </div>
      {!groups.length && <div className="muted small food-note">{t('Nothing scheduled for this day.')}</div>}
      {groups.map(g => (
        <div key={g.time} className="food-dose-group">
          <div className="food-dose-h">
            <span className="muted small">{g.time}</span>
            {g.open.length > 1 && (
              <Button size="xs" variant="plain" onClick={() => takeAll(g.open)}>
                {t('Take all ({0})', fmtNum(g.open.length))}
              </Button>
            )}
          </div>
          <div className="sect-b">
            {g.doses.map(d => (
              <DoseRow key={d.item.id + d.time} d={d} date={date} />
            ))}
          </div>
        </div>
      ))}
    </section>
  )
}
