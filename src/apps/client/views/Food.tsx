// The Food tab: one day of the diary (nutrition's Today, root docs/WAVE3.md step 3). The day's
// numbers against its targets, then each meal with what was logged in it. Tap an entry to change
// its amount or meal or delete it; + on a meal searches for a food to add there. The day comes
// with what waits to be sent on top, from store/useFood.ts. Tap a meal's name for its macros and
// nutrients (components/FoodMealInfo.tsx).
// Logging again (area 2): an empty day offers to repeat the day before and an empty meal the same
// meal of the day before; ⋯ on a meal copies it from the day before or to the next days, or saves
// it as a meal; under a meal, the foods that usually come with what is in it, one tap each.
// What the numbers say (area 7, components/FoodPlan.tsx): on today what fits now and this week so
// far; days up to a week ahead are planned, with the shopping list; the meal plan's saved meals
// wait in their meal on their weekdays until eaten.
import { useState, type CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { diary, useDiaryDay, useFood, useFoodDay, useFoodPrefs } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { fmtDate, fmtNum } from '@forklift/core/format'
import { dayFrom, kcalOf, macroLines, shiftDay } from '../lib/food-day.ts'
import { amountLabel, basisOf } from '../lib/food-amount.ts'
import {
  daysCount,
  drinkText,
  energyNum,
  energyText,
  energyUnitLabel,
  foodsCount,
  macroLabel,
  macroNum,
  mealLabel,
  measureText
} from '../lib/food-labels.ts'
import { dayNoteOf } from '@forklift/core/day-notes'
import { DayNoteRow, confirmSheet } from '../sheets.tsx'
import { foodAmountSheet } from '../components/FoodAmountSheet.tsx'
import { drinksInfoSheet, mealInfoSheet } from '../components/FoodMealInfo.tsx'
import QuickMark from '../components/QuickMark.tsx'
import { quickEntrySheet } from '../components/QuickEntrySheet.tsx'
import { trackSheet } from '../components/FoodTrack.tsx'
import { isPending } from '../lib/food-outbox.ts'
import { isQuickEntry } from '../lib/food-shortcuts.ts'
import { useFoodUser, useSavedMeals } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import { mealBefore, nextDays, repeatCount, shortNames } from '../lib/food-copy.ts'
import { WaterCard } from '../components/FoodWater.tsx'
import { SupplementsToday } from '../components/FoodSupplements.tsx'
import { ProteinMeals, TrainingChips } from '../components/FoodTraining.tsx'
import { PlanMeal, PlannedDay, PlannedRow, WeekSoFar, WhatFits, type PlannedFor } from '../components/FoodPlan.tsx'
import { isLogged, lastPlanDay, plannedOn, withinPlan } from '../lib/food-plan.ts'
import Icon from '../components/Icon.tsx'
import { Button, Row, Section, TextField } from '../components/ui.tsx'
import type {
  Companion,
  DayTargets,
  DiaryDay,
  DiaryEntry,
  DiaryMeal,
  NutrientTotals
} from '@forklift/contract/food/types'
import { foodToday } from '@forklift/core/food-prefs'
import './food.css'

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)

/** "Today", "Yesterday", or the date. */
function dayTitle(date: string, today: string): string {
  if (date === today) return t('Today')
  if (date === shiftDay(today, -1)) return t('Yesterday')
  if (date === shiftDay(today, 1)) return t('Tomorrow')
  return fmtDate(date, true)
}

function Totals({
  day,
  totals,
  targets,
  targetsKnown,
  training
}: {
  day: DiaryDay
  totals: NutrientTotals
  targets: DayTargets | null
  targetsKnown: boolean
  training: { training: boolean | null; delta: number } | null
}) {
  const nav = useNavigate()
  const lines = macroLines(totals, targets)
  return (
    <div className="card food-totals">
      {lines.map(l => {
        const value = l.value == null ? '–' : (l.atLeast ? '≥ ' : '') + macroNum(l.code, l.value)
        const of = l.target != null ? ' / ' + macroNum(l.code, l.target) : ''
        const unit = l.code === 'energy' ? '' : ' g'
        return (
          <div key={l.code} className={'food-macro food-' + l.code + (l.over ? ' over' : '')}>
            <div className="pbar-t">
              <span>{macroLabel(l.code)}</span>
              <span className="pbar-n">
                {value}
                {of}
                {unit}
              </span>
            </div>
            {l.share != null && (
              <span
                className="pbar"
                role="progressbar"
                aria-label={macroLabel(l.code)}
                aria-valuemin={0}
                aria-valuemax={Math.round(l.target!)}
                aria-valuenow={Math.round(Math.min(l.value ?? 0, l.target!))}
              >
                <i style={{ '--p': l.share } as CSSProperties} />
              </span>
            )}
          </div>
        )
      })}
      {!targets && targetsKnown && (
        <div className="food-note food-notargets">
          <span className="muted small">{t('No targets set yet.')}</span>
          <Button size="sm" variant="tinted" onClick={() => nav('/food/targets/setup')}>
            {t('Set your targets')}
          </Button>
        </div>
      )}
      {targets && training?.training != null && training.delta !== 0 && (
        <div className="muted small food-note">
          {training.training
            ? t('Training day: {0} more', energyText(training.delta))
            : t('Rest day: {0} less', energyText(Math.abs(training.delta)))}
        </div>
      )}
      {lines.some(l => l.atLeast) && (
        <div className="muted small food-note">{t('≥ means some foods do not say how much they hold.')}</div>
      )}
      <ProteinMeals day={day} targets={targets} />
    </div>
  )
}

function EntryRow({ e, meals }: { e: DiaryEntry; meals: { id: string; name: string }[] }) {
  const nav = useNavigate()
  const b = basisOf(e.snapshot)
  const kcal = kcalOf(e.nutrients)
  const waiting = isPending(e.id)
  const quick = isQuickEntry(e)
  // a food still waiting has no amounts from the server to change: it can only be taken back
  const takeBack = () =>
    confirmSheet({
      title: t('Do not send “{0}”?', e.name),
      message: t('It has not reached the server yet.'),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: () => {
        diary.remove(e).catch(err => toast((err as Error).message))
      }
    })
  const open = () =>
    waiting
      ? takeBack()
      : foodAmountSheet({
          name: e.name,
          brand: e.brand,
          basis: b,
          amount: e.amount,
          unit: quick && e.unit === 'serving' ? 'serving:entry' : e.unit,
          meal: e.mealSlot,
          meals,
          action: t('Save'),
          onSave: async c => {
            await diary.update(e, { amount: c.amount, unit: c.unit, mealSlot: c.meal })
          },
          onIngredients:
            e.recipeId || e.snapshot.made ? () => void nav(`/food/entry/${e.id}?date=${e.date}`) : undefined,
          quick,
          onEdit: quick ? () => quickEntrySheet({ date: e.date, meal: e.mealSlot, meals, entry: e }) : undefined,
          onDuplicate: () => {
            diary.duplicate(e).then(
              d =>
                toast(t('Duplicated'), {
                  action: t('Undo'),
                  onAction: () => {
                    diary.remove(d).catch(err => toast((err as Error).message))
                  }
                }),
              err => toast((err as Error).message)
            )
          },
          onDelete: async () => {
            try {
              await diary.remove(e)
              toast(t('Deleted'), {
                action: t('Undo'),
                onAction: () => {
                  diary.restore(e).catch(err => toast((err as Error).message))
                }
              })
            } catch (err) {
              toast((err as Error).message)
            }
          }
        })
  return (
    <button type="button" className="lrow tap food-entry" onClick={open}>
      <span className="lrow-m">
        <span className="lrow-t">
          {e.name}
          {quick && <QuickMark />}
        </span>
        <span className="lrow-s">
          {waiting
            ? t('Waiting to send')
            : [e.brand, amountLabel(b, e.amount, e.unit, fmtNum)].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="lrow-v">{kcal == null || waiting ? '–' : energyNum(kcal)}</span>
    </button>
  )
}

const errText = (e: unknown) => (e as Error).message

/** What waits to be sent, and what the server would not take once it was. */
function Waiting() {
  const n = useFood(s => s.outbox.length)
  const refused = useFood(s => s.refused)
  if (!n && !refused.length) return null
  return (
    <>
      {n > 0 && (
        <div className="muted small food-note food-waiting">
          {t('Waiting to send: {0}. The totals count them once the server has them.', n)}
        </div>
      )}
      {refused.length > 0 && (
        <div className="card food-error">
          <div>{t('These could not be saved: {0}', refused.join(', '))}</div>
          <div style={{ height: 10 }} />
          <Button size="sm" onClick={() => useFood.getState().clearRefused()}>
            {t('OK')}
          </Button>
        </div>
      )}
    </>
  )
}

/** Copies a meal or a day into `date`, says how many, and offers Undo for all of them. */
async function copyInto(c: { fromDate: string; toDate: string; fromMeal?: string; toMeal?: string }) {
  try {
    const copied = await diary.copy(c)
    if (!copied.length) {
      toast(t('Nothing to copy from that day.'))
      return
    }
    toast(t('Copied {0}', foodsCount(copied.length)), {
      action: t('Undo'),
      onAction: () => {
        diary.removeMany(copied).catch(e => toast(errText(e)))
      }
    })
  } catch (e) {
    toast(errText(e))
  }
}

/** ⋯ on a meal: copy it from the day before or to the next days, or save it as a meal. */
function MealMenu({ meal, date, close }: { meal: DiaryMeal; date: string; close: () => void }) {
  const [days, setDays] = useState<string[]>([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const name0 = mealLabel(meal)
  const copyTo = async () => {
    setBusy(true)
    try {
      for (const d of days) await diary.copy({ fromDate: date, toDate: d, fromMeal: meal.id, toMeal: meal.id })
      toast(t('Copied to {0}', daysCount(days.length)))
      close()
    } catch (e) {
      toast(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    setBusy(true)
    try {
      // no name typed: it takes the meal's name, as the placeholder says
      await diary.saveMeal(name.trim() || name0, meal.entries)
      toast(t('Saved {0}', name.trim() || name0))
      close()
    } catch (e) {
      toast(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="food-mealmenu">
      <h3>{name0}</h3>
      <Button
        icon="copy"
        onClick={() => {
          close()
          copyInto({ fromDate: shiftDay(date, -1), toDate: date, fromMeal: meal.id, toMeal: meal.id })
        }}
      >
        {t('Copy from the day before')}
      </Button>
      {meal.entries.length > 0 && (
        <>
          <div className="muted small food-amount-h">{t('Copy to')}</div>
          <div className="chips" role="group" aria-label={t('Copy to')}>
            {nextDays(date).map(d => (
              <button
                key={d}
                type="button"
                className={'chip nocap' + (days.includes(d) ? ' on' : '')}
                aria-pressed={days.includes(d)}
                onClick={() => setDays(s => (s.includes(d) ? s.filter(x => x !== d) : [...s, d]))}
              >
                {fmtDate(d)}
              </button>
            ))}
          </div>
          <Button variant="tinted" icon="calendar" disabled={busy || !days.length} onClick={copyTo}>
            {days.length ? t('Copy to {0}', daysCount(days.length)) : t('Pick the days')}
          </Button>
          <div className="muted small food-amount-h">{t('Save as a meal')}</div>
          <div className="food-portion">
            <TextField
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder={name0}
              maxLength={80}
              aria-label={t('Name of the saved meal')}
            />
            <Button size="sm" variant="tinted" disabled={busy} onClick={save}>
              {t('Save')}
            </Button>
          </div>
          <div className="muted small">
            {t('Log these {0} again in one tap, from Saved meals when you add food.', foodsCount(meal.entries.length))}
          </div>
          <PlanMeal meal={meal} date={date} close={close} />
        </>
      )}
    </div>
  )
}

/** A food that usually comes with one in the meal: + logs it at its usual portion. */
function CompanionRow({ c, date, meal }: { c: Companion; date: string; meal: string }) {
  const amount = c.unit === 'g' || c.unit === 'ml' ? measureText(c.amount, c.unit) : `${fmtNum(c.amount)} ×`
  const add = async () => {
    try {
      const e = await diary.add(
        { date, mealSlot: meal, foodId: c.foodId, amount: c.amount, unit: c.unit, sourceKind: 'recent' },
        c.name
      )
      toast(t('Logged {0}', c.name), {
        action: t('Undo'),
        onAction: () => {
          diary.remove(e).catch(err => toast(errText(err)))
        }
      })
    } catch (e) {
      toast(errText(e))
    }
  }
  return (
    <button
      type="button"
      className="lrow tap food-entry food-offer"
      onClick={add}
      aria-label={t('Log {0} again, {1}', c.name, amount)}
    >
      <span className="food-offer-i" aria-hidden="true">
        <Icon name="plus" />
      </span>
      <span className="lrow-m">
        <span className="lrow-t">{c.name}</span>
        <span className="lrow-s">{t('Usually with {0} · {1}', c.with.split(',')[0]!, amount)}</span>
      </span>
      <span className="lrow-v muted">{c.energy == null ? '' : energyNum(c.energy)}</span>
    </button>
  )
}

/** A meal's name, which opens what the meal adds up to. */
function MealName({ name, open }: { name: string; open: () => void }) {
  return (
    <h2 className="sect-t">
      <button type="button" className="food-meal-n" aria-haspopup="dialog" onClick={open}>
        {name}
        <Icon name="info" />
      </button>
    </h2>
  )
}

function Meals({
  day,
  date,
  before,
  comp,
  planned
}: {
  day: DiaryDay
  date: string
  before: DiaryDay | null
  comp: Record<string, Companion[]>
  planned: Record<string, PlannedFor>
}) {
  const nav = useNavigate()
  const meals = day.meals.map(m => ({ id: m.id, name: m.name }))
  const prev = shiftDay(date, -1)
  const again = date === foodToday() ? t('Same as yesterday') : t('Same as the day before')
  return (
    <>
      {day.meals.map(m => {
        const kcal = kcalOf(m.subtotal.totals)
        const was = mealBefore(m, before)
        const wasKcal = was ? kcalOf(was.subtotal.totals) : null
        const usual = comp[m.id] ?? []
        const plan = planned[m.id] ?? []
        return (
          <section key={m.id} className="sect food-meal" aria-label={mealLabel(m)}>
            <div className="food-meal-h">
              <MealName name={mealLabel(m)} open={() => mealInfoSheet(date, m.id)} />
              {m.entries.length > 0 && (
                <span className="muted small">
                  {(m.subtotal.flags.energy === 'partial' ? '≥ ' : '') + (kcal == null ? '–' : energyNum(kcal))}{' '}
                  {energyUnitLabel()}
                </span>
              )}
              <button
                type="button"
                className="iconbtn"
                aria-label={t('More for {0}', mealLabel(m))}
                onClick={() =>
                  useUI.getState().openSheet((close: () => void) => <MealMenu meal={m} date={date} close={close} />)
                }
              >
                <Icon name="more" />
              </button>
              <button
                type="button"
                className="iconbtn"
                aria-label={t('Add to {0}', mealLabel(m))}
                onClick={() => nav(`/food/add?date=${date}&meal=${encodeURIComponent(m.id)}`)}
              >
                <Icon name="plus" />
              </button>
            </div>
            {(m.entries.length > 0 || was || usual.length > 0 || plan.length > 0) && (
              <div className="sect-b">
                {plan.map(x => (
                  <PlannedRow key={x.p.id} p={x.p} meal={x.meal} date={date} />
                ))}
                {was && !plan.length && (
                  <button
                    type="button"
                    className="lrow tap food-entry food-offer"
                    onClick={() => copyInto({ fromDate: prev, toDate: date, fromMeal: m.id, toMeal: m.id })}
                  >
                    <span className="food-offer-i" aria-hidden="true">
                      <Icon name="repeat" />
                    </span>
                    <span className="lrow-m">
                      <span className="lrow-t">{again}</span>
                      <span className="lrow-s">{shortNames(was.entries)}</span>
                    </span>
                    <span className="lrow-v muted">{wasKcal == null ? '' : energyNum(wasKcal)}</span>
                  </button>
                )}
                {m.entries.map(e => (
                  <EntryRow key={e.id} e={e} meals={meals} />
                ))}
                {usual.map(c => (
                  <CompanionRow key={c.foodId} c={c} date={date} meal={m.id} />
                ))}
              </div>
            )}
          </section>
        )
      })}
      {day.drinks.entries.length > 0 && (
        <section className="sect food-meal" aria-label={t('Drinks')}>
          <div className="food-meal-h">
            <MealName name={t('Drinks')} open={() => drinksInfoSheet(date)} />
            <span className="muted small">{drinkText(day.drinks.ml)}</span>
          </div>
          <div className="sect-b">
            {day.drinks.entries.map(e => (
              <EntryRow key={e.id} e={e} meals={meals} />
            ))}
          </div>
        </section>
      )}
    </>
  )
}

/** A line on today's diary when the weekly check-in has new targets to look at. */
function CheckInDue() {
  const nav = useNavigate()
  const { data: due } = useQuery(
    trpc.food.checkIn.get.queryOptions({ date: foodToday() }, { select: s => s.due && !!s.proposal })
  )
  if (!due) return null
  return (
    <button type="button" className="card food-checkin" onClick={() => nav('/food/checkin')}>
      <Icon name="scale" />
      <span className="lrow-m">
        <b>{t('Weekly check-in')}</b>
        <span className="muted small">{t('New targets from what you really burn')}</span>
      </span>
      <Icon name="chevronRight" />
    </button>
  )
}

export default function Food() {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const today = foodToday()
  // the past, today and up to a week of planning; anything further in the address lands on today
  const date = withinPlan(dayFrom(params.get('date'), today), today)
  const { day, targets, targetsKnown, training, loading, error, reload } = useFoodDay(date)
  const S = useStore(s => s.S)
  const note = dayNoteOf(S, date)
  const prev = shiftDay(date, -1)
  // the day before, for "Repeat yesterday" and an empty meal's "Same as yesterday"
  const before = useDiaryDay(prev)
  // "usually with": follows what is in each meal, so a change to the day asks for it again
  const withFood = !!day?.meals.some(m => m.entries.some(e => e.foodId))
  const { data: companions } = useQuery(
    trpc.food.diary.companions.queryOptions({ date }, { enabled: withFood, select: r => r.meals })
  )
  const comp = (withFood && companions) || {}
  const repeat = repeatCount(day, before)
  // the meal plan: saved meals set to this weekday, each in its meal until eaten
  useFoodPrefs()
  const onPlan = plannedOn(useFoodUser()?.settings.mealPlan, date)
  const savedMeals = useSavedMeals(onPlan.length > 0).data
  const entries = day?.meals.flatMap(m => m.entries) ?? []
  const planned: Record<string, PlannedFor> = {}
  for (const p of onPlan) {
    const meal = savedMeals?.find(x => x.id === p.mealId)
    if (meal && day && !isLogged(p, entries)) (planned[p.slot] ??= []).push({ p, meal })
  }
  const meals = day?.meals.map(m => ({ id: m.id, name: m.name })) ?? []
  const go = (d: string) => setParams(d === today ? {} : { date: d }, { replace: true })

  return (
    <div className="narrow food">
      <div className="hdr">
        <div className="food-title">
          <h1>{t('Food')}</h1>
          {/* on another day the date takes you back to today, so the bar keeps one width and the
              arrows stay where they are from one day to the next */}
          {date === today ? (
            <div className="sub">{dayTitle(date, today)}</div>
          ) : (
            <button
              type="button"
              className="sub food-day"
              aria-label={t('{0}, back to today', dayTitle(date, today))}
              onClick={() => go(today)}
            >
              {dayTitle(date, today)}
            </button>
          )}
        </div>
        <div className="hdr-actions">
          <button
            type="button"
            className="iconbtn"
            aria-label={t('Previous day')}
            onClick={() => go(shiftDay(date, -1))}
          >
            <Icon name="chevronLeft" />
          </button>
          <button
            type="button"
            className="iconbtn"
            aria-label={t('Next day')}
            disabled={date >= lastPlanDay(today)}
            onClick={() => go(shiftDay(date, 1))}
          >
            <Icon name="chevronRight" />
          </button>
          <button type="button" className="iconbtn" aria-label={t('Targets')} onClick={() => nav('/food/targets')}>
            <Icon name="target" />
          </button>
          <Button
            size="sm"
            variant="primary"
            icon="plus"
            disabled={!day}
            onClick={() => trackSheet({ date, meals, nav: to => nav(to) })}
          >
            {t('Track')}
          </Button>
        </div>
      </div>

      {error && !day && (
        <div className="card food-error">
          <div>{error}</div>
          <div style={{ height: 10 }} />
          <Button size="sm" icon="reset" onClick={reload}>
            {t('Try again')}
          </Button>
        </div>
      )}
      {!day && loading && <div className="muted food-loading">{t('Loading…')}</div>}

      {day && (
        <>
          <TrainingChips date={date} />
          <Totals
            day={day}
            totals={day.totals.combined}
            targets={targets}
            targetsKnown={targetsKnown}
            training={training}
          />
          {date === today && <WeekSoFar today={today} />}
          {date > today && <PlannedDay />}
          {date === today && <CheckInDue />}
          {error && <div className="muted small food-note">{error}</div>}
          <Waiting />
          {repeat > 0 && (
            <Button
              variant="tinted"
              icon="repeat"
              className="food-repeat"
              onClick={() => copyInto({ fromDate: prev, toDate: date })}
            >
              {date === today
                ? t('Repeat yesterday · {0}', foodsCount(repeat))
                : t('Repeat the day before · {0}', foodsCount(repeat))}
            </Button>
          )}
          {S.showWater !== false && <WaterCard day={day} date={date} goal={targets?.water} />}
          {date === today && <WhatFits date={date} totals={day.totals.combined} targets={targets} meals={meals} />}
          <Meals day={day} date={date} before={before} comp={comp} planned={planned} />
          <div style={{ height: 8 }} />
          <Button icon="plus" onClick={() => nav(`/food/add?date=${date}`)}>
            {t('Add food')}
          </Button>
          <SupplementsToday date={date} />
        </>
      )}

      {day && (
        <div className="food-daynote">
          <Section>
            <Row
              icon="chart"
              title={t('Vitamins and minerals')}
              subtitle={t('What you get enough of, and what you do not')}
              accessory="chevron"
              onClick={() => nav('/food/nutrients')}
            />
            <Row
              icon="calendar"
              title={t('Meal plan')}
              subtitle={t('Saved meals on set days, ticked off when eaten')}
              accessory="chevron"
              onClick={() => nav('/food/plan')}
            />
            <Row
              icon="list"
              title={t('Shopping list')}
              subtitle={t('Everything planned for the next days, added up')}
              accessory="chevron"
              onClick={() => nav('/food/shopping')}
            />
          </Section>
        </div>
      )}

      {note && (
        <div className="food-daynote">
          <DayNoteRow iso={date} note={note} />
        </div>
      )}
    </div>
  )
}
