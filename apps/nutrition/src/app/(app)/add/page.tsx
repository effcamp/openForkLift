'use client'
// Add food to a meal: the food browser with the meal set. The meal and the day sit at the top
// as pills, so logging lunch from the breakfast screen is one tap, not a trip back.
import { useSearchParams } from 'next/navigation'
import { useApp } from '@/components/AppProvider'
import { defaultMeal } from '@/components/AddSheet'
import { FoodBrowser } from '@/components/FoodBrowser'
import { mealIcon } from '@/lib/client/icons'
import Icon from '@/components/Icon'
import { DatePill, Header } from '@/components/ui'
import { addDays, localISO, PLAN_DAYS, relDay } from '@/lib/client/format'

export default function AddPage() {
  const { t, fmt, user } = useApp()
  const params = useSearchParams()
  const date = params.get('date') ?? localISO()
  const meal = params.get('meal') ?? defaultMeal(user.settings.mealSlots)
  const set = (next: { date?: string; meal?: string }) => window.history.replaceState(null, '', `/add?date=${next.date ?? date}&meal=${next.meal ?? meal}`)
  return (
    <>
      <Header title={t('add.title')} back={{ label: t('common.back'), to: '/' }} />
      <div className="fs-where -mt-2">
        <label className="pill-select">
          <Icon name={mealIcon(meal, user.settings.mealSlots.find((m) => m.id === meal)?.name)} />
          <span className="truncate">{user.settings.mealSlots.find((m) => m.id === meal)?.name ?? meal}</span>
          <Icon name="chevronDown" />
          <select value={meal} onChange={(e) => set({ meal: e.target.value })} aria-label={t('food.meal')}>
            {user.settings.mealSlots.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </label>
        <DatePill value={date} onChange={(d) => set({ date: d })} label={t('food.date')} max={addDays(localISO(), PLAN_DAYS)} format={(d) => relDay(d, t, fmt.date)} />
      </div>
      <FoodBrowser mode="log" date={date} meal={meal} />
    </>
  )
}
