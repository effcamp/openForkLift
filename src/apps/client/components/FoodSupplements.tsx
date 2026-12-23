// The day's supplements on the diary day (nutrition's Today card): the doses the stack's schedule
// has due, by time of day, each taken with one tap, a time's open doses all at once. What was taken,
// for its time or without one, moves below them, so the next one to take is on top (#546); it says
// what it adds to the day (#363). The stack itself is on its own screen (views/Supplements.tsx).
import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { takeDose, takeDoses, untake, useIntakes, useStack } from '../lib/supplement-data.ts'
import { t } from '@forklift/core/i18n'
import { fmtClock, fmtClockTime, fmtNum } from '@forklift/core/format'
import { doseCount, dosesByTime, extraIntakes, intakeOf, nextFirst, type Dose } from '../lib/supplements.ts'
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

/** "8:01 PM": when it was taken, on this phone's clock. */
export const takenTime = (i: Pick<Intake, 'takenAt'>): string => fmtClock(Date.parse(i.takenAt))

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

/**
 * What the lists show, still while a double tap lasts: a dose taken or taken back changes its button and
 * moves rows, and the second tap would land on the other button, or on another supplement's. `hold`
 * answers when they move again: until then a button that was tapped is not to be used.
 */
export function useStill<T>(now: T): [T, () => Promise<void>] {
  const [held, setHeld] = useState<{ value: T } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const waiting = useRef<(() => void)[]>([])
  const hold = () => {
    setHeld(h => h ?? { value: now })
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      setHeld(null)
      for (const go of waiting.current.splice(0)) go()
    }, DOUBLE_TAP_MS)
    return new Promise<void>(r => waiting.current.push(r))
  }
  return [held ? held.value : now, hold]
}

/** A finger on its way when the rows move lands where another supplement is by then: too soon to be meant for it. */
export const MOVED_MS = 350

/** Drops a tap that comes right after the rows changed places. `order` names them from the top; empty before there are any. */
function useTapAfterMove(order: string): (e: MouseEvent) => void {
  const last = useRef(order)
  const movedAt = useRef(-Infinity)
  useLayoutEffect(() => {
    if (last.current && last.current !== order) movedAt.current = performance.now()
    last.current = order
  }, [order])
  return e => {
    if (performance.now() - movedAt.current < MOVED_MS) e.stopPropagation()
  }
}

/** "Take all (2)": a time's open doses, once however fast it is tapped. */
function TakeAllButton({ doses, date, hold }: { doses: Dose[]; date: string; hold: () => Promise<void> }) {
  const takeAll = async () => {
    try {
      const n = await takeDoses(doses, date)
      toast(t('{0} supplements taken', fmtNum(n)))
    } catch (e) {
      toast((e as Error).message)
    }
  }
  const { save, busy } = useSave({ mutationFn: () => Promise.all([takeAll(), hold()]) })
  return (
    <Button size="xs" variant="plain" disabled={busy} onClick={() => save()}>
      {t('Take all ({0})', fmtNum(doses.length))}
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
        <span className="lrow-s">{`${takenTime(i)} · ${doseText(i.servings, i.snapshot)}`}</span>
        <span className="lrow-s">{addsText(i)}</span>
      </span>
      <Taken />
    </div>
  )
}

/** A dose still to take; its time is above it. */
function OpenRow({ d, date, hold }: { d: Dose; date: string; hold: () => Promise<void> }) {
  return (
    <div className="lrow food-dose">
      <span className="lrow-m">
        <span className="lrow-t">{d.item.supplement.name}</span>
        <span className="lrow-s">{doseText(d.servings, d.item.supplement)}</span>
      </span>
      <TakeButton take={() => takeDose(d.item, date, d.time, d.servings)} hold={hold} />
    </div>
  )
}

/** A dose taken, with the time it was due. */
function TakenRow({ d, intake }: { d: Dose; intake?: Intake }) {
  return (
    <div className="lrow food-dose">
      <span className="lrow-m">
        <span className="lrow-t">{d.item.supplement.name}</span>
        <span className="lrow-s">
          {`${fmtClockTime(d.time)} · ${doseText(intake?.servings ?? d.servings, d.item.supplement)}`}
        </span>
        {intake && <span className="lrow-s">{addsText(intake)}</span>}
      </span>
      <Taken />
    </div>
  )
}

/** Give it the day as its key: what it holds still is that day's. */
export function SupplementsToday({ date }: { date: string }) {
  const nav = useNavigate()
  const stack = useStack(date).data
  const taken = useIntakes(date).data
  const [{ items, intakes }, hold] = useStill({ items: stack, intakes: taken ?? [] })
  const day = nextFirst(items ?? [], intakes)
  const dropTap = useTapAfterMove(day.open.map(d => d.item.id + d.time).join())
  if (!items) return null
  const open = () => nav(`/food/supplements?date=${date}`)

  const extra = extraIntakes(intakes, [...day.open, ...day.taken])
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

  const groups = dosesByTime(day.open)
  const done = day.taken.length + extra.length > 0
  const count = doseCount(items)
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
      {!groups.length && !done && <div className="muted small food-note">{t('Nothing scheduled for this day.')}</div>}
      <div onClickCapture={dropTap}>
        {groups.map(g => (
          <div key={g.time} className="food-dose-group">
            <div className="food-dose-h">
              <span className="muted small">{fmtClockTime(g.time)}</span>
              {g.doses.length > 1 && <TakeAllButton doses={g.doses} date={date} hold={hold} />}
            </div>
            <div className="sect-b">
              {g.doses.map(d => (
                <OpenRow key={d.item.id + d.time} d={d} date={date} hold={hold} />
              ))}
            </div>
          </div>
        ))}
      </div>
      {done && (
        <div className="food-dose-group">
          <div className="food-dose-h">
            <span className="muted small">{t('Taken')}</span>
          </div>
          <div className="sect-b">
            {day.taken.map(d => (
              <TakenRow key={d.item.id + d.time} d={d} intake={intakeOf(d, intakes)} />
            ))}
            {extra.map(i => (
              <ExtraRow key={i.id} i={i} />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
