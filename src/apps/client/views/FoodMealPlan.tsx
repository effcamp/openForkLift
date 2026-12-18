// The meal plan (nutrition's Settings, Meals, Meal plan): saved
// meals on certain weekdays. Each waits in its meal on the Food tab on its days until it is eaten,
// and one tap on its circle logs it. Every change is saved at once, in nutrition's mealPlan setting.
import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { patchSettings, useDiaryDay } from '../store/useFood.ts'
import { useSavedMeals, userQuery } from '../lib/food-queries.ts'
import { t } from '@forklift/core/i18n'
import { DAYS } from '@forklift/core/format'
import { energyText, mealLabel } from '../lib/food-labels.ts'
import { MAX_PLAN, newPlanId, sameDays } from '../lib/food-plan.ts'
import { DayChips, WEEK } from '../components/FoodPlan.tsx'
import EmptyState from '../components/EmptyState.tsx'
import Icon from '../components/Icon.tsx'
import { Button, MenuButton, Section } from '../components/ui.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import type { MealPlanItem } from '@forklift/contract/food/types'
import { foodToday } from '@forklift/core/food-prefs'
import './food.css'
import './food-numbers.css'

const toast = (msg: string) => useUI.getState().toast(msg)

/** "every day", "Monday to Friday", "weekends", or the days: "Mo, We, Fr". */
function daysText(d: number[]): string {
  if (d.length === 7) return t('every day')
  if (sameDays(d, [1, 2, 3, 4, 5])) return t('Monday to Friday')
  if (sameDays(d, [0, 6])) return t('weekends')
  return WEEK.filter(x => d.includes(x))
    .map(x => t(DAYS[x]))
    .join(', ')
}

/** A choice with its name in front: "Meal  Breakfast ⌄". */
function Pick({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="fnum-pick">
      <span className="muted small">{label}</span>
      {children}
    </div>
  )
}

type Saved = NonNullable<ReturnType<typeof useSavedMeals>['data']>
type Slot = { value: string; label: string }

// One planned meal: its name and days, its place on the diary, and a way to take it off.
function PlanLine({
  p,
  m,
  slots,
  slotName,
  onRemove,
  set
}: {
  p: MealPlanItem
  m: Saved[number] | undefined
  slots: Slot[]
  slotName: (id: string) => string
  onRemove: () => void
  set: (change: Partial<MealPlanItem>) => void
}) {
  return (
    <div className="lrow fnum-plan-line">
      <div className="fnum-plan-top">
        <span className="lrow-m">
          <span className="lrow-t">{m?.name ?? '…'}</span>
          <span className="lrow-s">
            {[
              slotName(p.slot),
              daysText(p.days),
              typeof m?.totals.totals.energy === 'number' ? energyText(m.totals.totals.energy) : null
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <button
          type="button"
          className="iconbtn"
          aria-label={t('Remove {0} from the plan', m?.name ?? '')}
          onClick={onRemove}
        >
          <Icon name="trash" />
        </button>
      </div>
      {slots.length > 0 && (
        <Pick label={t('Meal')}>
          <MenuButton title={t('Meal')} value={p.slot} options={slots} onChange={v => set({ slot: v })} />
        </Pick>
      )}
      <DayChips days={p.days} onChange={d => set({ days: d })} label={t('Days')} />
    </div>
  )
}

// A saved meal, the diary meal it goes in and its days, or a word on how to save one first.
function AddToPlan({
  saved,
  slots,
  pick,
  setMealId,
  into,
  setSlot,
  days,
  setDays,
  full,
  add
}: {
  saved: Saved
  slots: Slot[]
  pick: string
  setMealId: (id: string) => void
  into: string
  setSlot: (id: string) => void
  days: number[]
  setDays: (d: number[]) => void
  full: boolean
  add: () => void
}) {
  return !saved.length ? (
    <EmptyState
      icon="calendar"
      title={t('No saved meals yet')}
      text={t('On the Food tab, open a meal with ⋯ and plan it from there.')}
    />
  ) : (
    <div className="lrow fnum-plan-line">
      <Pick label={t('Saved meal')}>
        <MenuButton
          title={t('Saved meal')}
          value={pick}
          options={saved.map(m => ({ value: m.id, label: m.name }))}
          onChange={setMealId}
        />
      </Pick>
      {slots.length > 0 && (
        <Pick label={t('Meal')}>
          <MenuButton title={t('Meal')} value={into} options={slots} onChange={setSlot} />
        </Pick>
      )}
      <DayChips days={days} onChange={setDays} label={t('Days')} />
      <Button variant="tinted" icon="plus" disabled={!pick || !into || full} onClick={add}>
        {t('Add for {0}', daysText(days))}
      </Button>
    </div>
  )
}

const firstId = (saved: Saved | undefined) => saved?.[0]?.id || ''
const firstValue = (slots: Slot[]) => slots[0]?.value || ''
// lines whose saved meal is gone (deleted from the add screen) are left out
const planLines = (plan: MealPlanItem[], saved: Saved | undefined) =>
  plan.flatMap(p => {
    const m = saved?.find(x => x.id === p.mealId)
    return m || !saved ? [{ p, m }] : []
  })
// opened from a saved meal, back is the saved meals
const backTo = (from: string | null) =>
  from ? { back: '/food/foods?view=meals', from: t('Saved meals') } : { back: '/food', from: t('Food') }

export default function FoodMealPlan() {
  const today = foodToday()
  const day = useDiaryDay(today)
  const userQ = useQuery(userQuery())
  const savedQ = useSavedMeals()
  const user = userQ.data
  const saved = savedQ.data
  const error = (!user && userQ.error) || (!saved && savedQ.error)
  // opened from a saved meal: that one is picked, and back is the saved meals
  const from = useSearchParams()[0].get('meal')
  const [mealId, setMealId] = useState(from ?? '')
  const [slot, setSlot] = useState('')
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5])
  const plan = user?.settings.mealPlan ?? []
  const slots = (day?.meals ?? []).map(m => ({ value: m.id, label: mealLabel(m) }))
  const slotName = (id: string) => slots.find(s => s.value === id)?.label ?? id
  const pick = mealId || firstId(saved)
  const into = slot || firstValue(slots)
  const save = async (next: MealPlanItem[]) => {
    try {
      await patchSettings({ mealPlan: next })
    } catch (e) {
      toast((e as Error).message)
    }
  }
  const set = (id: string, change: Partial<MealPlanItem>) =>
    void save(plan.map(p => (p.id === id ? { ...p, ...change } : p)))
  const lines = planLines(plan, saved)

  return (
    <div className="narrow food">
      <PageHeader {...backTo(from)} title={t('Meal plan')} />
      {error && <div className="card food-error">{error.message}</div>}
      {(!user || !saved) && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {user && saved && (
        <>
          {lines.length > 0 && (
            <Section
              footer={t(
                'Each meal waits in its place on the Food tab on its days. Tap it once it is eaten and it is logged, or × to skip it that day.'
              )}
            >
              {lines.map(({ p, m }) => (
                <PlanLine
                  key={p.id}
                  p={p}
                  m={m}
                  slots={slots}
                  slotName={slotName}
                  onRemove={() => void save(plan.filter(x => x.id !== p.id))}
                  set={change => set(p.id, change)}
                />
              ))}
            </Section>
          )}

          <Section title={t('Add to the plan')}>
            <AddToPlan
              saved={saved}
              slots={slots}
              pick={pick}
              setMealId={setMealId}
              into={into}
              setSlot={setSlot}
              days={days}
              setDays={setDays}
              full={plan.length >= MAX_PLAN}
              add={() => void save([...plan, { id: newPlanId(), mealId: pick, slot: into, days }])}
            />
          </Section>
        </>
      )}
    </div>
  )
}
