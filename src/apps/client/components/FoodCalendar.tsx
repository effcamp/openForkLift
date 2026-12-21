// The diary's calendar: any day to go to, with a dot per meal under it, filled when it was logged.
// A day with all its meals is tinted, so a gap shows at a glance (lib/food-calendar.ts).
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { todayISO } from '@forklift/core/format'
import { mealsToLog } from '@forklift/core/food-prefs'
import { loggedDay } from '../lib/food-calendar.ts'
import { mealLabel } from '../lib/food-labels.ts'
import { lastPlanDay } from '../lib/food-plan.ts'
import { useFoodUser } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import { DatePicker, type DayMark } from './DateField.tsx'

function FoodCalendar({ date, onPick, close }: { date: string; onPick: (day: string) => void; close: () => void }) {
  const today = todayISO()
  const [month, setMonth] = useState(date.slice(0, 7))
  const meals = mealsToLog(useFoodUser()?.settings.mealSlots ?? [])
  const { data } = useQuery(trpc.food.diary.logged.queryOptions({ from: `${month}-01`, to: lastOf(month) }))
  const mark = (iso: string): DayMark | null => {
    const d = loggedDay(iso, today, meals, data)
    if (!d) return null
    const logged = d.meals.filter(m => m.logged).length
    return {
      full: d.full,
      label: t('{0} of {1} meals logged', logged, d.meals.length),
      dots: d.meals.map((m, i) => <i key={i} className={m.logged ? 'done' : 'miss'} />)
    }
  }
  return (
    <DatePicker
      value={date}
      max={lastPlanDay(today)}
      label={t('Day')}
      onPick={onPick}
      close={close}
      mark={mark}
      onMonth={setMonth}
      legend={
        meals.length > 0 && (
          <p className="muted small food-cal-legend">
            {t('A dot for each meal, filled when logged: {0}.', meals.map(m => mealLabel(m)).join(', '))}
          </p>
        )
      }
    />
  )
}

/** The last day of a 'YYYY-MM' month. */
function lastOf(month: string): string {
  const [y = 0, m = 1] = month.split('-').map(Number)
  return `${month}-${new Date(y, m, 0).getDate()}`
}

export const foodCalendarSheet = (date: string, onPick: (day: string) => void) =>
  useUI.getState().openSheet((close: () => void) => <FoodCalendar date={date} onPick={onPick} close={close} />)
