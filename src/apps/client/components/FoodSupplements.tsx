// The day's supplements on the diary day (nutrition's Today card): the doses the stack's schedule
// has due, by time of day, each taken with one tap, a time's open doses all at once, and what was
// taken without a time. What was taken says what it adds to the day (#363). The stack
// itself is on its own screen (views/Supplements.tsx).
import { useNavigate } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { takeDose, takeDoses, untake, useIntakes, useStack } from '../lib/supplement-data.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { doseCount, dosesByTime, dueDoses, extraIntakes, intakeOf, type Dose } from '../lib/supplements.ts'
import { energyText, macroLabel, measureText } from '../lib/food-labels.ts'
import { servingUnitLabel } from '../lib/supplement-labels.ts'
import { useSave } from '../lib/use-save.ts'
import Icon from './Icon.tsx'
import { Button } from './ui.tsx'
import type { Intake, Supplement } from '@forklift/contract/food/types'

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)

/** "2 × 1 capsule", "1 × 5 g". */
export function doseText(servings: number, s: Pick<Supplement, 'servingQuantity' | 'servingUnit'>): string {
  return `${fmtNum(servings)} × ${fmtNum(s.servingQuantity)} ${servingUnitLabel(s.servingUnit, s.servingQuantity)}`
}

/** "20:01": when it was taken, on this phone's clock. */
export function clockOf(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** What one taken adds to the day: "Protein 7 g, 30 kcal", or that nothing of it counts and why. */
export function addsText(i: Pick<Intake, 'countsTowardTotals' | 'nutrients'>): string | null {
  if (!i.countsTowardTotals) return t('Not counted in the totals')
  if (!i.nutrients) return null // a server that does not say
  if (!Object.keys(i.nutrients).length) return t('Its label has nothing to add to the totals')
  const { energy } = i.nutrients
  const parts = ['protein', 'carbohydrate', 'fat'].flatMap(code => {
    const v = i.nutrients?.[code]
    return v ? [`${macroLabel(code)} ${measureText(v, 'g')}`] : []
  })
  if (energy) parts.push(energyText(energy))
  return parts.length ? '+ ' + parts.join(', ') : null
}

/** The second tap of a double tap has landed by then; one after it is meant. */
export const DOUBLE_TAP_MS = 500
const doubleTapOver = () => new Promise<void>(r => setTimeout(r, DOUBLE_TAP_MS))

/**
 * Says a dose was taken, with Undo; a dose taken already says so. Answers whether it is taken now,
 * and if so not before a double tap is over: the server is often faster than its second tap, which
 * would then take the next dose, or one of the supplement under a sheet that just closed.
 */
export async function takeWithToast(run: () => Promise<Intake>, tapped = doubleTapOver()): Promise<boolean> {
  const taken = await takeAndSay(run)
  if (taken) await tapped
  return taken
}
async function takeAndSay(run: () => Promise<Intake>): Promise<boolean> {
  try {
    const intake = await run()
    toast(t('Marked as taken'), {
      action: t('Undo'),
      onAction: () => {
        untake(intake).catch(e => toast((e as Error).message))
      }
    })
    return true
  } catch (e) {
    const already = (e as { code?: string }).code === 'already_taken'
    toast(already ? t('Already taken for this time') : (e as Error).message)
    return already
  }
}

/**
 * "Take": a double tap takes one dose, another tap after it the next. `hold` keeps a list as it is
 * for as long, and answers when it moves again.
 */
export function TakeButton({ take, hold }: { take: () => Promise<Intake>; hold?: () => Promise<void> }) {
  const { save, busy } = useSave({ mutationFn: () => takeWithToast(take, hold?.()) })
  return (
    <Button size="xs" variant="tinted" disabled={busy} onClick={() => save()}>
      {t('Take')}
    </Button>
  )
}

const Taken = () => (
  <span className="food-taken">
    <Icon name="check" />
    {t('Dose taken')}
  </span>
)

function ExtraRow({ i }: { i: Intake }) {
  return (
    <div className="lrow food-dose">
      <span className="lrow-m">
        <span className="lrow-t">{i.snapshot.name}</span>
        <span className="lrow-s">{`${clockOf(i.takenAt)} · ${doseText(i.servings, i.snapshot)}`}</span>
        <span className="lrow-s">{addsText(i)}</span>
      </span>
      <Taken />
    </div>
  )
}

function DoseRow({ d, date, intake }: { d: Dose; date: string; intake?: Intake }) {
  return (
    <div className="lrow food-dose">
      <span className="lrow-m">
        <span className="lrow-t">{d.item.supplement.name}</span>
        <span className="lrow-s">{doseText(intake?.servings ?? d.servings, d.item.supplement)}</span>
        {intake && <span className="lrow-s">{addsText(intake)}</span>}
      </span>
      {d.taken || intake ? <Taken /> : <TakeButton take={() => takeDose(d.item, date, d.time, d.servings)} />}
    </div>
  )
}

export function SupplementsToday({ date }: { date: string }) {
  const nav = useNavigate()
  const items = useStack(date).data
  const intakes = useIntakes(date).data ?? []
  if (!items) return null
  const open = () => nav(`/food/supplements?date=${date}`)

  const doses = dueDoses(items)
  const extra = extraIntakes(intakes, doses)
  if (!items.length && !extra.length)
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

  const groups = dosesByTime(doses)
  const count = doseCount(items)
  const takeAll = async (list: Dose[]) => {
    try {
      const n = await takeDoses(list, date)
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
      {!groups.length && !extra.length && (
        <div className="muted small food-note">{t('Nothing scheduled for this day.')}</div>
      )}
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
              <DoseRow key={d.item.id + d.time} d={d} date={date} intake={intakeOf(d, intakes)} />
            ))}
          </div>
        </div>
      ))}
      {extra.length > 0 && (
        <div className="sect-b food-dose-group">
          {extra.map(i => (
            <ExtraRow key={i.id} i={i} />
          ))}
        </div>
      )}
    </section>
  )
}
