// The Food tab's Diary (its other tabs: views/Foods.tsx, views/FoodTargets.tsx): one day, as in
// nutrition's Today. The day's numbers against its targets, then each meal with what was logged in it. Tap an entry to change
// its amount or meal or delete it; the + at the end of the screen adds (components/FoodFab.tsx). The day comes
// with what waits to be sent on top, from store/useFood.ts. Tap a meal's name for its macros and
// nutrients (components/FoodMealInfo.tsx).
// Logging again (area 2): an empty day offers to repeat the day before and an empty meal the same
// meal of the day before; ⋯ on a meal copies, saves or plans it (components/FoodMealMenu.tsx); under a meal, the foods that usually come with what is in it, one tap each.
// Each meal is one line until it is tapped (components/FoodMealCard.tsx, #364).
// What the numbers say (area 7, components/FoodPlan.tsx): on today what fits now; days up to a
// week ahead are planned, with the shopping list; the meal plan's saved meals wait in
// their meal on their weekdays until eaten or skipped, and are gone once the day is over.
import { useEffect, useState, type MouseEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { useFoodNames, useShownNames } from '../store/useFoodNames.ts'
import { diary, useDiaryDay, useFood, useFoodDay, useFoodPrefs, type FoodDay } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum, todayISO } from '@forklift/core/format'
import { dayFrom, kcalOf, macroLines } from '../lib/food-day.ts'
import { amountLabel, basisOf } from '../lib/food-amount.ts'
import { listNames, type Shown } from '../lib/food-name.ts'
import { drinkText, energyNum, energyText, foodsCount, macroLabel, mealLabel } from '../lib/food-labels.ts'
import { dayNoteOf } from '@forklift/core/day-notes'
import { DayNoteRow, confirmSheet, menuPopover } from '../sheets.tsx'
import { foodAmountSheet } from '../components/FoodAmountSheet.tsx'
import { drinksInfoSheet, mealInfoSheet } from '../components/FoodMealInfo.tsx'
import FoodDayBar from '../components/FoodDayBar.tsx'
import { useDaySwipe } from '../lib/use-day-swipe.ts'
import FoodMealCard from '../components/FoodMealCard.tsx'
import { mealMenu } from '../components/FoodMealMenu.tsx'
import FoodMacros from '../components/FoodMacros.tsx'
import FoodTop from '../components/FoodTop.tsx'
import QuickMark from '../components/QuickMark.tsx'
import { quickEntrySheet } from '../components/QuickEntrySheet.tsx'
import { isPending } from '../lib/food-outbox.ts'
import { refusedText } from '../lib/food-refused.ts'
import { isQuickEntry } from '../lib/food-shortcuts.ts'
import { useFoodUser, useSavedMeals } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import { copyOnce, mealBefore, repeatCount, shortNames, type Copy } from '../lib/food-copy.ts'
import { FoodMealGap } from '../components/FoodMealGap.tsx'
import { WaterCard, drinkSheet } from '../components/FoodWater.tsx'
import { SupplementsToday } from '../components/FoodSupplements.tsx'
import { Bar, isOpenDay, ProteinMeals, TrainingChips } from '../components/FoodTraining.tsx'
import { PlannedDay, PlannedRow, WhatFits, type PlannedFor } from '../components/FoodPlan.tsx'
import { isLogged, lastPlanDay, plannedOn, withinPlan } from '../lib/food-plan.ts'
import Icon from '../components/Icon.tsx'
import { Button } from '../components/ui.tsx'
import type {
  DayTargets,
  DiaryDay,
  DiaryEntry,
  MealPlanItem,
  NutrientTotals,
  SavedMeal
} from '@forklift/contract/food/types'
import { addDays } from '@forklift/core/time'
import './food.css'

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)

function Totals({
  day,
  totals,
  targets,
  targetsKnown,
  training,
  open,
  swipe
}: {
  day: DiaryDay
  totals: NutrientTotals
  targets: DayTargets | null
  targetsKnown: boolean
  training: { training: boolean | null; delta: number } | null
  /** Today, in a loop, with nothing set or trained: a workout still makes it a training day. */
  open: boolean
  swipe: ReturnType<typeof useDaySwipe>
}) {
  const nav = useNavigate()
  const [energy, ...macros] = macroLines(totals, targets)
  const partial = energy?.atLeast || macros.some(l => l.atLeast)
  return (
    <div className="day-swipe" {...swipe}>
      <div className="card food-totals">
        {energy && (
          <div className={'food-macro food-energy' + (energy.over ? ' over' : '')}>
            <div className="pbar-t">
              <span>{macroLabel('energy')}</span>
              <span className="pbar-n">
                {energy.value == null ? '–' : (energy.atLeast ? '≥ ' : '') + energyNum(energy.value)}
                {energy.target != null ? ' / ' + energyNum(energy.target) : ''}
              </span>
            </div>
            {energy.share != null && energy.target != null && (
              <Bar share={energy.share} label={macroLabel('energy')} max={energy.target} now={energy.value ?? 0} />
            )}
          </div>
        )}
        <FoodMacros lines={macros} />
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
              : open
                ? t('No workout yet: {0} less', energyText(Math.abs(training.delta)))
                : t('Rest day: {0} less', energyText(Math.abs(training.delta)))}
          </div>
        )}
        {partial && (
          <div className="muted small food-note">{t('≥ means some foods do not say how much they hold.')}</div>
        )}
        <ProteinMeals day={day} targets={targets} />
      </div>
    </div>
  )
}

/** The foods of a meal, or the drinks. */
function Entries({ list, meals }: { list: DiaryEntry[]; meals: { id: string; name: string }[] }) {
  const names = listNames(
    list.map(e => ({ id: e.foodId, name: e.name, brand: e.brand, source: e.snapshot.source })),
    useShownNames()
  )
  return list.map((e, i) => <EntryRow key={e.id} e={e} shown={names[i]} meals={meals} />)
}

function EntryRow({
  e,
  shown,
  meals
}: {
  e: DiaryEntry
  shown: Shown | undefined
  meals: { id: string; name: string }[]
}) {
  const nav = useNavigate()
  const b = basisOf(e.snapshot)
  const kcal = kcalOf(e.nutrients)
  const waiting = isPending(e.id)
  const quick = isQuickEntry(e)
  // a food still waiting has no amounts from the server to change: it can only be taken back
  const takeBack = () =>
    confirmSheet({
      title: t('Do not send “{0}”?', shown?.text ?? e.name),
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
          detailsOf: e.foodId,
          kept: true,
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
        <span className={'lrow-t' + (shown?.fold ? ' food-name' : '')}>
          {shown?.text ?? e.name}
          {quick && <QuickMark />}
        </span>
        <span className="lrow-s">
          {waiting
            ? t('Waiting to send')
            : [shown?.alike && shown.real, e.brand, amountLabel(b, e.amount, e.unit, fmtNum)]
                .filter(Boolean)
                .join(' · ')}
        </span>
      </span>
      <span className="lrow-v">{kcal == null || waiting ? '–' : energyNum(kcal)}</span>
    </button>
  )
}

const errText = (e: unknown) => (e as Error).message

/** What waits to be sent, and what the server would not take once it was. */
function Waiting() {
  // one taken back is gone for the person, though the server still has to hear of it
  const n = useFood(s => s.outbox.filter(x => !(x.op === 'add' && x.gone)).length)
  const refused = useFood(s => s.refused)
  const meals = useFoodUser()?.settings.mealSlots
  const names = useShownNames()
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
          <div>{t('The server did not take these. Log them again another way if you still want them.')}</div>
          <ul className="food-refused">
            {refused.map(x => (
              <li key={x.key}>{refusedText(x, names, meals)}</li>
            ))}
          </ul>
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
async function copyInto(c: Copy) {
  try {
    const copied = await copyOnce(c, () => diary.copy(c))
    if (!copied) return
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

function Meals({
  day,
  date,
  before,
  planned
}: {
  day: DiaryDay
  date: string
  before: DiaryDay | null
  planned: Record<string, PlannedFor>
}) {
  const meals = day.meals.map(m => ({ id: m.id, name: m.name }))
  const prev = addDays(date, -1)
  // every meal starts as one line (Settings → Food); the ones tapped are the other way until the day or the page is left
  const folded = useStore(s => s.S.foldMeals !== false)
  const [tapped, setTapped] = useState<readonly string[]>([])
  const fold = (id: string) => ({
    open: folded === tapped.includes(id),
    toggle: () => setTapped(o => (o.includes(id) ? o.filter(x => x !== id) : [...o, id]))
  })
  const names = useShownNames()
  const again = date === todayISO() ? t('Same as yesterday') : t('Same as the day before')
  return (
    <div className="food-meals">
      {day.meals.map(m => {
        const was = mealBefore(m, before)
        const wasKcal = was ? kcalOf(was.subtotal.totals) : null
        const plan = planned[m.id] ?? []
        const copyBefore = () => void copyInto({ fromDate: prev, toDate: date, fromMeal: m.id, toMeal: m.id })
        return (
          <FoodMealCard
            key={m.id}
            name={mealLabel(m)}
            entries={m.entries}
            subtotal={m.subtotal}
            planned={plan.length}
            info={() => mealInfoSheet(date, m.id)}
            more={button => mealMenu(button, m, date, copyBefore)}
            {...fold(m.id)}
          >
            {plan.map(x => (
              <PlannedRow key={x.p.id} p={x.p} meal={x.meal} date={date} />
            ))}
            {was && !plan.length && (
              <button type="button" className="lrow tap food-entry food-offer" onClick={copyBefore}>
                <span className="food-offer-i" aria-hidden="true">
                  <Icon name="repeat" />
                </span>
                <span className="lrow-m">
                  <span className="lrow-t">{again}</span>
                  <span className="lrow-s">{shortNames(was.entries, names)}</span>
                </span>
                <span className="lrow-v muted">{wasKcal == null ? '' : energyNum(wasKcal)}</span>
              </button>
            )}
            <Entries list={m.entries} meals={meals} />
          </FoodMealCard>
        )
      })}
      {day.drinks.entries.length > 0 && (
        <FoodMealCard
          name={t('Drinks')}
          entries={day.drinks.entries}
          subtotal={day.drinks.subtotal}
          value={drinkText(day.drinks.ml)}
          info={() => drinksInfoSheet(date)}
          {...fold('drinks:')}
        >
          <Entries list={day.drinks.entries} meals={meals} />
        </FoodMealCard>
      )}
    </div>
  )
}

/** A line on today's diary when the weekly check-in has new targets to look at. */
function CheckInDue() {
  const nav = useNavigate()
  const { data: due } = useQuery(
    trpc.food.checkIn.get.queryOptions({ date: todayISO() }, { select: s => s.due && !!s.proposal })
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

// The saved meals planned for this day that are not logged yet, by the meal they go in.
function plannedFor(onPlan: MealPlanItem[], savedMeals: SavedMeal[] | undefined, day: DiaryDay | null) {
  const entries = day?.meals.flatMap(m => m.entries) ?? []
  const planned: Record<string, PlannedFor> = {}
  for (const p of onPlan) {
    const meal = savedMeals?.find(x => x.id === p.mealId)
    if (meal && day && !isLogged(p, entries)) (planned[p.slot] ??= []).push({ p, meal })
  }
  return planned
}
// Without the water card (it is off, or nothing is known of the day), a drink is added from the menu.
const drinkItem = (card: boolean, date: string) =>
  !card ? [{ icon: 'glass', label: t('Add a drink'), onClick: () => drinkSheet(date) }] : []

function LoadState({
  day,
  error,
  loading,
  reload
}: {
  day: DiaryDay | null
  error: string | null
  loading: boolean
  reload: () => void
}) {
  return (
    <>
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
    </>
  )
}

interface DayBodyProps {
  day: DiaryDay
  date: string
  today: string
  go: (d: string) => void
  fd: FoodDay
  before: DiaryDay | null
  planned: Record<string, PlannedFor>
  swipe: ReturnType<typeof useDaySwipe>
  meals: { id: string; name: string }[]
}
// The day once it is read: totals, meals, water, supplements and what fits.
function DayBody({ day, date, today, go, fd, before, planned, swipe, meals }: DayBodyProps) {
  const S = useStore(s => s.S)
  const { targets, targetsKnown, training, error } = fd
  const prev = addDays(date, -1)
  const settings = useFoodUser()?.settings
  const repeat = repeatCount(day, before, settings?.mealSlots)
  return (
    <>
      <Totals
        day={day}
        totals={day.totals.combined}
        targets={targets}
        targetsKnown={targetsKnown}
        training={training}
        open={date === today && settings?.dayTargets?.source !== 'weekdays' && isOpenDay(S, date)}
        swipe={swipe}
      />
      <TrainingChips date={date} />
      {date > today && <PlannedDay />}
      {date === today && <CheckInDue />}
      <FoodMealGap date={date} today={today} go={go} />
      {error && <div className="muted small food-note">{error}</div>}
      <Waiting />
      {repeat > 0 && (
        <Button
          variant="tinted"
          icon="repeat"
          className="food-repeat"
          onClick={() => void copyInto({ fromDate: prev, toDate: date })}
        >
          {date === today
            ? t('Repeat yesterday · {0}', foodsCount(repeat))
            : t('Repeat the day before · {0}', foodsCount(repeat))}
        </Button>
      )}
      <Meals key={date} day={day} date={date} before={before} planned={planned} />
      <div style={{ height: 18 }} />
      {S.showWater !== false && <WaterCard day={day} date={date} goal={targets?.water} />}
      <SupplementsToday key={'supps ' + date} date={date} />
      {date === today && S.showFits !== false && (
        <WhatFits date={date} totals={day.totals.combined} targets={targets} meals={meals} />
      )}
    </>
  )
}

/** A day the server never answered for: what waits here to be added to it, and more water. */
function UnreadDay({ day, date, goal }: { day: DiaryDay; date: string; goal: number | null | undefined }) {
  const showWater = useStore(s => s.S.showWater !== false)
  return (
    <>
      <Waiting />
      <Meals key={date} day={day} date={date} before={null} planned={{}} />
      <div style={{ height: 18 }} />
      {showWater && <WaterCard day={day} date={date} goal={goal} read={false} />}
    </>
  )
}

export default function Food() {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const today = todayISO()
  // the past, today and up to a week of planning; anything further in the address lands on today
  const date = withinPlan(dayFrom(params.get('date'), today), today)
  const fd = useFoodDay(date)
  const { day, read, loading, error, reload } = fd
  const S = useStore(s => s.S)
  const note = dayNoteOf(S, date)
  const prev = addDays(date, -1)
  // the day before, for "Repeat yesterday" and an empty meal's "Same as yesterday"
  const before = useDiaryDay(prev)
  // the meal plan: saved meals set to this weekday, each in its meal until eaten, skipped or the day is over
  useFoodPrefs()
  useFoodNames() // asked here, in one go with the day
  const onPlan = plannedOn(useFoodUser()?.settings.mealPlan, date, today)
  const savedMeals = useSavedMeals(onPlan.length > 0).data
  const planned = plannedFor(onPlan, savedMeals, read ? day : null)
  const meals = day?.meals.map(m => ({ id: m.id, name: m.name })) ?? []
  // today as it is at the tap: the calendar can have been open since yesterday
  const go = (d: string) => setParams(d === todayISO() ? {} : { date: d }, { replace: true })
  // opened on today by its date (a reminder does): today it stays, also after midnight
  useEffect(() => {
    if (params.get('date') !== today) return
    const rest = new URLSearchParams(params)
    rest.delete('date')
    setParams(rest, { replace: true })
  }, [params, setParams, today])
  const swipe = useDaySwipe(
    step => go(addDays(date, step)),
    step => step < 0 || date < lastPlanDay(today)
  )

  // what is not one of the day's meals: planning, and the settings
  const openMenu = (e: MouseEvent<HTMLButtonElement>) =>
    menuPopover(e.currentTarget, t('Food options'), [
      ...drinkItem(!!day && S.showWater !== false, date),
      {
        icon: 'repeat',
        label: date === today ? t('Copy all of yesterday') : t('Copy all of the day before'),
        disabled: !before?.meals.some(m => m.entries.length),
        onClick: () => copyInto({ fromDate: prev, toDate: date })
      },
      { icon: 'calendar', label: t('Meal plan'), onClick: () => nav('/food/plan') },
      { icon: 'list', label: t('Shopping list'), onClick: () => nav('/food/shopping') },
      { icon: 'gear', label: t('Food settings'), onClick: () => nav('/settings/food') }
    ])

  return (
    <div className="narrow food">
      <FoodTop
        tab="diary"
        sub={<div className="sub">{date > today ? t('What you plan to eat') : t('What you ate and drank')}</div>}
      >
        <button
          type="button"
          className="iconbtn"
          aria-label={t('Food options')}
          aria-haspopup="dialog"
          onClick={openMenu}
        >
          <Icon name="more" />
        </button>
      </FoodTop>
      <FoodDayBar date={date} today={today} go={go} />

      <LoadState day={read ? day : null} error={error} loading={loading} reload={reload} />

      {day && !read && <UnreadDay day={day} date={date} goal={fd.targets?.water} />}
      {day && read && (
        <DayBody
          day={day}
          date={date}
          today={today}
          go={go}
          fd={fd}
          before={before}
          planned={planned}
          swipe={swipe}
          meals={meals}
        />
      )}

      {note && (
        <div className="food-daynote">
          <DayNoteRow iso={date} note={note} />
        </div>
      )}
    </div>
  )
}
