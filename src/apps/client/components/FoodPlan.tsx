// What the numbers say on the diary day: what fits now and this
// week so far on today, the line on a day planned ahead, and the meal plan's saved meals waiting in
// their meal until eaten. The rules are in lib/food-fits.ts and lib/food-plan.ts; the day is
// views/Food.tsx.
import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { diary, patchSettings } from '../store/useFood.ts'
import { useStore } from '../store/useStore.ts'
import type { State } from '@forklift/core/model'
import { t } from '@forklift/core/i18n'
import { DAYS, fmtNum } from '@forklift/core/format'
import { mealFor, shiftDay } from '../lib/food-day.ts'
import { amountLabel, basisOf } from '../lib/food-amount.ts'
import {
  ON_TARGET_KCAL,
  PROTEIN_GAP,
  candidatesOf,
  mondayOf,
  remaining,
  weekSoFar,
  whatFits
} from '../lib/food-fits.ts'
import { MAX_PLAN, newPlanId, skipOn, toggleDay, weekdayOf } from '../lib/food-plan.ts'
import { shortNames } from '../lib/food-copy.ts'
import { energyNum, energyText, mealLabel } from '../lib/food-labels.ts'
import { foodUser } from '../lib/food-queries.ts'
import { queryClient, trpc } from '../lib/query.ts'
import Icon from './Icon.tsx'
import { Button } from './ui.tsx'
import type {
  DayTargets,
  DiaryMeal,
  Food,
  MealPlanItem,
  NutrientTotals,
  SavedMeal
} from '@forklift/contract/food/types'
import { foodToday } from '@forklift/core/food-prefs'
import '../views/food-numbers.css'

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)
const errText = (e: unknown) => (e as Error).message

/** Three foods you often eat that fit what is left of today, one tap each at your usual portion. */
export function WhatFits({
  date,
  totals,
  targets,
  meals
}: {
  date: string
  totals: NutrientTotals
  targets: DayTargets | null
  meals: { id: string; name: string }[]
}) {
  const recent = useQuery(trpc.food.foods.recent.queryOptions(undefined, { select: r => r.items })).data
  // read again after each log: the list's last portions and what is left both change
  useEffect(() => {
    void queryClient.refetchQueries({ ...trpc.food.foods.recent.queryFilter(), stale: true }, { cancelRefetch: false })
  }, [totals.count])
  if (!recent || !targets || totals.count === 0) return null
  const left = remaining(totals.totals, targets)
  const picks = whatFits(candidatesOf(recent), left)
  if (!picks.length) return null
  const proteinFirst = left.protein !== undefined && left.protein >= PROTEIN_GAP
  const log = async (f: Food) => {
    try {
      const e = await diary.logLast(f, date, mealFor(meals, null, new Date().getHours()))
      if (e)
        toast(t('Logged {0}', f.name), {
          action: t('Undo'),
          onAction: () => {
            diary.remove(e).catch(err => toast(errText(err)))
          }
        })
    } catch (err) {
      toast(errText(err))
    }
  }
  // its × is the switch in Settings → Food: put away once, it stays away
  const show = (on: boolean) =>
    useStore.getState().update((s: State) => {
      s.showFits = on
    })
  const hide = () => {
    show(false)
    toast(t('Turned off. Switch it back on under Settings, Food.'), { action: t('Undo'), onAction: () => show(true) })
  }
  return (
    <section className="card fnum-fits" aria-labelledby="fnum-fits-h">
      <div className="fnum-fits-h">
        <h2 id="fnum-fits-h">
          <Icon name="sparkles" /> {t('What fits now')}
        </h2>
        <button type="button" className="iconbtn" aria-label={t('Turn off What fits now')} onClick={hide}>
          <Icon name="xmark" />
        </button>
      </div>
      <p className="muted small">
        {proteinFirst
          ? t('{0} g of protein to go. These are foods you really eat:', fmtNum(Math.round(left.protein!)))
          : t('{0} left. These fit:', energyText(Math.max(0, left.energy ?? 0)))}
      </p>
      <div className="sect-b">
        {picks.map(p => {
          const f = p.food.food
          const portion = f.last ? amountLabel(basisOf(f), f.last.amount, f.last.unit, fmtNum) : ''
          const sub = [
            portion,
            p.food.protein !== undefined ? `${fmtNum(Math.round(p.food.protein))} g ${t('Protein')}` : null,
            p.proteinShare !== null && proteinFirst ? t('{0} % of the gap', Math.round(p.proteinShare * 100)) : null
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <button
              key={f.id}
              type="button"
              className="lrow tap food-entry food-offer"
              onClick={() => void log(f)}
              aria-label={t('Log {0} again, {1}', f.name, portion)}
            >
              <span className="food-offer-i" aria-hidden="true">
                <Icon name="plus" />
              </span>
              <span className="lrow-m">
                <span className="lrow-t">{f.name}</span>
                <span className="lrow-s">{sub}</span>
              </span>
              <span className="lrow-v muted">{p.food.energy !== undefined ? energyNum(p.food.energy) : ''}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

/** The week so far against the target, Monday to yesterday: room for a bigger weekend, or a heads-up. */
export function WeekSoFar({ today }: { today: string }) {
  const from = mondayOf(today)
  const to = shiftDay(today, -1)
  const { data: days } = useQuery(
    // Monday and Tuesday have under two whole days before them
    trpc.food.analytics.history.queryOptions({ from, to }, { enabled: from < to, select: r => r.days })
  )
  if (!days || from >= to) return null
  const b = weekSoFar(
    days.map(d => ({
      date: d.date,
      logged: d.logged,
      incomplete: d.incomplete,
      energy: d.food.energy,
      target: d.targets?.energy ?? null
    })),
    today
  )
  if (!b) return null
  const v = energyText(Math.abs(b.kcal))
  const on = Math.abs(b.kcal) <= ON_TARGET_KCAL
  return (
    <div className={'muted small food-note fnum-week' + (on ? ' on' : '')}>
      <Icon name="calendar" />{' '}
      {on
        ? t('This week: right on target')
        : b.kcal < 0
          ? t('This week: {0} under so far', v)
          : t('This week: {0} over so far', v)}
    </div>
  )
}

/** A day ahead: what is logged there is planned, and the shopping list adds it up. */
export function PlannedDay() {
  const nav = useNavigate()
  return (
    <div className="card fnum-planned">
      <span className="lrow-m">
        <b>
          <Icon name="calendar" /> {t('Planned')}
        </b>
        <span className="muted small">{t('What you log here counts when its day comes.')}</span>
      </span>
      <Button size="sm" variant="tinted" icon="list" onClick={() => nav('/food/shopping')}>
        {t('Shopping list')}
      </Button>
    </div>
  )
}

/** The meal plan's lines for one meal of a day that are not eaten yet, each with its saved meal. */
export type PlannedFor = { p: MealPlanItem; meal: SavedMeal }[]

/** A saved meal the plan puts here: tap it when it is eaten, and it is logged; × skips it on this day only. */
export function PlannedRow({ p, meal, date }: { p: MealPlanItem; meal: SavedMeal; date: string }) {
  const [busy, setBusy] = useState(false)
  const kcal = meal.totals.totals.energy
  const log = async () => {
    setBusy(true)
    try {
      const made = await diary.logMeal(meal.id, date, p.slot)
      toast(t('Logged {0}', meal.name), {
        action: t('Undo'),
        onAction: () => {
          diary.removeMany(made).catch(e => toast(errText(e)))
        }
      })
    } catch (e) {
      toast(errText(e))
    } finally {
      setBusy(false)
    }
  }
  const setSkipped = async (skipped: boolean) => {
    const plan = (await foodUser()).settings.mealPlan ?? []
    await patchSettings({ mealPlan: skipOn(plan, p.id, date, skipped, foodToday()) })
  }
  const skip = async () => {
    setBusy(true)
    try {
      await setSkipped(true)
      toast(t('Skipped {0} on this day', meal.name), {
        action: t('Undo'),
        onAction: () => {
          setSkipped(false).catch(e => toast(errText(e)))
        }
      })
    } catch (e) {
      toast(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="fnum-plan">
      <button
        type="button"
        className="lrow tap food-entry food-offer fnum-plan-row"
        disabled={busy}
        onClick={() => void log()}
        aria-label={t('Eaten: log {0}', meal.name)}
      >
        <span className="fnum-tick" aria-hidden="true">
          <Icon name="check" />
        </span>
        <span className="lrow-m">
          <span className="lrow-t">{meal.name}</span>
          <span className="lrow-s">
            {t('Planned')} · {shortNames(meal.items)}
          </span>
        </span>
        <span className="lrow-v muted">{typeof kcal === 'number' ? energyNum(kcal) : ''}</span>
      </button>
      <button
        type="button"
        className="iconbtn"
        disabled={busy}
        aria-label={t('Skip {0} on this day', meal.name)}
        onClick={() => void skip()}
      >
        <Icon name="xmark" />
      </button>
    </div>
  )
}

/** The week from Monday, as the chips show it (0 = Sunday). */
export const WEEK = [1, 2, 3, 4, 5, 6, 0]

/** Weekday chips; the last one on stays on. */
export function DayChips({
  days,
  onChange,
  label
}: {
  days: number[]
  onChange: (d: number[]) => void
  label: string
}) {
  return (
    <div className="chips fnum-days" role="group" aria-label={label}>
      {WEEK.map(d => (
        <button
          key={d}
          type="button"
          className={'chip' + (days.includes(d) ? ' on' : '')}
          aria-pressed={days.includes(d)}
          onClick={() => onChange(toggleDay(days, d))}
        >
          {t(DAYS[d])}
        </button>
      ))}
    </div>
  )
}

/** In a meal's ⋯: save the meal and put it on some weekdays, so it waits in this meal on those days. */
export function PlanMeal({ meal, date, close }: { meal: DiaryMeal; date: string; close: () => void }) {
  const nav = useNavigate()
  const [days, setDays] = useState<number[]>(() => [weekdayOf(date)])
  const [busy, setBusy] = useState(false)
  const plan = async () => {
    setBusy(true)
    try {
      const current = (await foodUser()).settings.mealPlan ?? []
      if (current.length >= MAX_PLAN) {
        toast(t('The meal plan is full.'))
        return
      }
      const saved = await diary.saveMeal(mealLabel(meal), meal.entries)
      await patchSettings({ mealPlan: [...current, { id: newPlanId(), mealId: saved.id, slot: meal.id, days }] })
      toast(t('Planned. It waits in {0} on its days.', mealLabel(meal)), {
        action: t('See plan'),
        onAction: () => nav('/food/plan')
      })
      close()
    } catch (e) {
      toast(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="muted small food-amount-h">{t('Plan this meal on')}</div>
      <DayChips days={days} onChange={setDays} label={t('Plan this meal on')} />
      <Button variant="tinted" icon="calendar" disabled={busy} onClick={() => void plan()}>
        {t('Plan it')}
      </Button>
      <div className="muted small">{t('It is saved as a meal and waits here on those days, one tap to log.')}</div>
    </>
  )
}
