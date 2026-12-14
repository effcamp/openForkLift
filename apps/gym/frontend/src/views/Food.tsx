// The Food tab: one day of the diary (nutrition's Today, root docs/WAVE3.md step 3). The day's
// numbers against its targets, then each meal with what was logged in it. Tap an entry to change
// its amount or meal or delete it; + on a meal searches for a food to add there. The day comes
// from nutrition's handlers in the one API (lib/food-api.ts), kept in store/useFood.ts.
import { useEffect, useState, type CSSProperties } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { useFood, dayState } from '../store/useFood.ts'
import { t } from '../lib/i18n.js'
import { fmtDate, fmtNum, todayISO } from '../lib/format.js'
import { dayFrom, kcalOf, macroLines, shiftDay } from '../lib/food-day.ts'
import { amountLabel, basisOf } from '../lib/food-amount.ts'
import { macroLabel, mealLabel } from '../lib/food-labels.ts'
import { dayNoteOf } from '../lib/day-notes.js'
import { DayNoteRow } from '../sheets.jsx'
import { foodAmountSheet } from '../components/FoodAmountSheet.tsx'
import { getCheckIn } from '../lib/food-api.ts'
import { WaterCard } from '../components/FoodWater.tsx'
import { SupplementsToday } from '../components/FoodSupplements.tsx'
import { Button, Icon } from '../components/typed.ts'
import type { DayTargets, DiaryDay, DiaryEntry, NutrientTotals } from '../types/food.ts'
import './food.css'

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)

/** "Today", "Yesterday", or the date. */
function dayTitle(date: string, today: string): string {
  if (date === today) return t('Today')
  if (date === shiftDay(today, -1)) return t('Yesterday')
  if (date === shiftDay(today, 1)) return t('Tomorrow')
  return fmtDate(date, true)
}

function Totals({ totals, targets, training }: { totals: NutrientTotals; targets: DayTargets | null; training: { training: boolean | null; delta: number } | null }) {
  const nav = useNavigate()
  const lines = macroLines(totals, targets)
  return <div className="card food-totals">
    {lines.map(l => {
      const value = l.value == null ? '–' : (l.atLeast ? '≥ ' : '') + fmtNum(Math.round(l.value))
      const of = l.target != null ? ' / ' + fmtNum(Math.round(l.target)) : ''
      const unit = l.code === 'energy' ? '' : ' g'
      return <div key={l.code} className={'food-macro food-' + l.code + (l.over ? ' over' : '')}>
        <div className="pbar-t"><span>{macroLabel(l.code)}</span><span className="pbar-n">{value}{of}{unit}</span></div>
        {l.share != null && <span className="pbar" role="progressbar" aria-label={macroLabel(l.code)} aria-valuemin={0} aria-valuemax={Math.round(l.target!)} aria-valuenow={Math.round(Math.min(l.value ?? 0, l.target!))}>
          <i style={{ '--p': l.share } as CSSProperties} />
        </span>}
      </div>
    })}
    {!targets && <div className="food-note food-notargets">
      <span className="muted small">{t('No targets set yet.')}</span>
      <Button size="sm" variant="tinted" onClick={() => nav('/food/targets/setup')}>{t('Set your targets')}</Button>
    </div>}
    {targets && training?.training != null && training.delta !== 0 && <div className="muted small food-note">
      {training.training ? t('Training day: {0} kcal more', fmtNum(training.delta)) : t('Rest day: {0} kcal less', fmtNum(Math.abs(training.delta)))}
    </div>}
    {lines.some(l => l.atLeast) && <div className="muted small food-note">{t('≥ means some foods do not say how much they hold.')}</div>}
  </div>
}

function EntryRow({ e, meals }: { e: DiaryEntry; meals: { id: string; name: string }[] }) {
  const food = useFood()
  const b = basisOf(e.snapshot)
  const kcal = kcalOf(e.nutrients)
  const open = () => foodAmountSheet({
    name: e.name, brand: e.brand, basis: b, amount: e.amount, unit: e.unit, meal: e.mealSlot, meals, action: t('Save'),
    onSave: async c => { await food.update(e, { amount: c.amount, unit: c.unit, mealSlot: c.meal }) },
    onDuplicate: () => {
      food.duplicate(e).then(d => toast(t('Duplicated'), { action: t('Undo'), onAction: () => { food.remove(d).catch(err => toast((err as Error).message)) } }),
        err => toast((err as Error).message))
    },
    onDelete: async () => {
      try {
        await food.remove(e)
        toast(t('Deleted'), { action: t('Undo'), onAction: () => { food.restore(e).catch(err => toast((err as Error).message)) } })
      } catch (err) { toast((err as Error).message) }
    },
  })
  return <button type="button" className="lrow tap food-entry" onClick={open}>
    <span className="lrow-m">
      <span className="lrow-t">{e.name}</span>
      <span className="lrow-s">{[e.brand, amountLabel(b, e.amount, e.unit, fmtNum)].filter(Boolean).join(' · ')}</span>
    </span>
    <span className="lrow-v">{kcal == null ? '–' : fmtNum(kcal)}</span>
  </button>
}

function Meals({ day, date }: { day: DiaryDay; date: string }) {
  const nav = useNavigate()
  const meals = day.meals.map(m => ({ id: m.id, name: m.name }))
  return <>
    {day.meals.map(m => {
      const kcal = kcalOf(m.subtotal.totals)
      return <section key={m.id} className="sect food-meal" aria-label={mealLabel(m)}>
        <div className="food-meal-h">
          <h2 className="sect-t">{mealLabel(m)}</h2>
          {m.entries.length > 0 && <span className="muted small">{(m.subtotal.flags.energy === 'partial' ? '≥ ' : '') + (kcal == null ? '–' : fmtNum(kcal))} {t('kcal')}</span>}
          <button type="button" className="iconbtn" aria-label={t('Add to {0}', mealLabel(m))} onClick={() => nav(`/food/add?date=${date}&meal=${encodeURIComponent(m.id)}`)}><Icon name="plus" /></button>
        </div>
        {m.entries.length > 0 && <div className="sect-b">{m.entries.map(e => <EntryRow key={e.id} e={e} meals={meals} />)}</div>}
      </section>
    })}
    {day.drinks.entries.length > 0 && <section className="sect food-meal" aria-label={t('Drinks')}>
      <div className="food-meal-h"><h2 className="sect-t">{t('Drinks')}</h2><span className="muted small">{fmtNum(day.drinks.ml)} ml</span></div>
      <div className="sect-b">{day.drinks.entries.map(e => <EntryRow key={e.id} e={e} meals={meals} />)}</div>
    </section>}
  </>
}

/** A line on today's diary when the weekly check-in has new targets to look at. */
function CheckInDue() {
  const nav = useNavigate()
  const [due, setDue] = useState(false)
  useEffect(() => {
    let live = true
    getCheckIn(todayISO()).then(s => { if (live) setDue(s.due && !!s.proposal) }, () => {})
    return () => { live = false }
  }, [])
  if (!due) return null
  return <button type="button" className="card food-checkin" onClick={() => nav('/food/checkin')}>
    <Icon name="scale" />
    <span className="lrow-m"><b>{t('Weekly check-in')}</b><span className="muted small">{t('New targets from what you really burn')}</span></span>
    <Icon name="chevronRight" />
  </button>
}

export default function Food() {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const today = todayISO()
  const date = dayFrom(params.get('date'), today)
  const { day, targets, training, loading, error } = useFood(dayState(date))
  const load = useFood(s => s.load)
  const S = useStore(s => s.S)
  const note = dayNoteOf(S, date)
  useEffect(() => { load(date) }, [date, load])
  const go = (d: string) => setParams(d === today ? {} : { date: d }, { replace: true })

  return <div className="narrow food">
    <div className="hdr">
      <div><h1>{t('Food')}</h1><div className="sub">{dayTitle(date, today)}</div></div>
      <div className="hdr-actions">
        <button type="button" className="iconbtn" aria-label={t('Previous day')} onClick={() => go(shiftDay(date, -1))}><Icon name="chevronLeft" /></button>
        {date !== today && <Button size="sm" onClick={() => go(today)}>{t('Today')}</Button>}
        <button type="button" className="iconbtn" aria-label={t('Next day')} onClick={() => go(shiftDay(date, 1))}><Icon name="chevronRight" /></button>
        <button type="button" className="iconbtn" aria-label={t('Targets')} onClick={() => nav('/food/targets')}><Icon name="target" /></button>
      </div>
    </div>

    {error && !day && <div className="card food-error">
      <div>{error}</div>
      <div style={{ height: 10 }} />
      <Button size="sm" icon="reset" onClick={() => load(date)}>{t('Try again')}</Button>
    </div>}
    {!day && loading && <div className="muted food-loading">{t('Loading…')}</div>}

    {day && <>
      <Totals totals={day.totals.combined} targets={targets} training={training} />
      {date === today && <CheckInDue />}
      {error && <div className="muted small food-note">{error}</div>}
      <WaterCard day={day} date={date} goal={targets?.water} />
      <Meals day={day} date={date} />
      <div style={{ height: 8 }} />
      <Button icon="plus" onClick={() => nav(`/food/add?date=${date}`)}>{t('Add food')}</Button>
      <SupplementsToday date={date} />
    </>}

    {note && <div className="food-daynote"><DayNoteRow iso={date} note={note} /></div>}
  </div>
}
