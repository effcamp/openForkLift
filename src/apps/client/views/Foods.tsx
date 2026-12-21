// The Foods tab: everything you log again, in one list (components/FoodList.tsx). A row's + logs it
// today, into the meal the hour suggests; from its sheet it can go into another. Either way the
// message names the meal, and the list stays.
import { useState } from 'react'
import { useDiaryDay } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { todayISO } from '@forklift/core/format'
import { mealFor } from '../lib/food-day.ts'
import { mealLabel } from '../lib/food-labels.ts'
import FoodList from '../components/FoodList.tsx'
import FoodTop from '../components/FoodTop.tsx'
import './food.css'

const stay = () => {}
const hourNow = () => new Date().getHours()

export default function Foods() {
  const date = todayISO()
  // Kept while the screen is open, so the meal it names does not change under a tap; a new day starts over.
  const [opened, setOpened] = useState(() => ({ date, hour: hourNow() }))
  if (opened.date !== date) setOpened({ date, hour: hourNow() })
  const day = useDiaryDay(date)
  const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
  const meal = mealFor(meals, null, opened.hour)
  const into = meals.find(m => m.id === meal)
  return (
    <div className="narrow food">
      <FoodTop
        tab="foods"
        sub={<div className="sub">{into ? t('+ adds to {0}, today', mealLabel(into)) : t('What you log again')}</div>}
      />
      <FoodList into={{ date, meal, meals, done: stay }} tab />
    </div>
  )
}
