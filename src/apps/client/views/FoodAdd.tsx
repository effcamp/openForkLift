// Adding to a meal of the diary: the meal on top, then everything there is to log in one list
// (components/FoodList.tsx). A barcode, a label, a quick entry and a described meal are behind the
// diary's + instead (components/FoodFab.tsx). What is logged from a sheet goes back to the day; a
// row's + stays here.
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useDiaryDay } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { todayISO } from '@forklift/core/format'
import { categoryLabel } from '../lib/food-categories.ts'
import { dayFrom, mealFor } from '../lib/food-day.ts'
import { useMealClock } from '../lib/meal-clock.ts'
import { foodListPath } from '../lib/food-tabs.ts'
import { mealLabel } from '../lib/food-labels.ts'
import { MealChips } from '../components/FoodAmountSheet.tsx'
import FoodList from '../components/FoodList.tsx'
import Icon from '../components/Icon.tsx'
import './food.css'

export default function FoodAdd() {
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const today = todayISO()
  const date = dayFrom(params.get('date'), today)
  const day = useDiaryDay(date) // the meals to log into
  const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
  const meal = mealFor(meals, params.get('meal'), date, useMealClock())
  const into = meals.find(m => m.id === meal)
  const pickMeal = (id: string) => {
    const next = new URLSearchParams(params)
    next.set('meal', id)
    setParams(next, { replace: true })
  }

  const dayPath = date === today ? '/food' : `/food?date=${date}`
  // a category of the Foods tab: what is logged leaves you in it
  const tab = params.get('tab') === 'foods'
  const done = () => {
    if (!tab) void nav(dayPath, { replace: true })
  }
  // a category is one level in: back is the categories
  const category = params.get('view') === 'categories' ? params.get('category') : null
  const up = new URLSearchParams(params)
  up.delete('category')
  const back = category ? foodListPath(up, 'categories') : dayPath

  return (
    <div className="narrow food">
      <div className="hdr">
        <button
          type="button"
          className="iconbtn"
          data-back={back}
          onClick={() => nav(back, { replace: !!category })}
          aria-label={category ? t('Categories') : t('Food')}
        >
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{category ? categoryLabel(category) : into ? t('Add to {0}', mealLabel(into)) : t('Add food')}</h1>
        </div>
      </div>
      <MealChips meals={meals} value={meal} onChange={pickMeal} bare />
      <FoodList into={{ date, meal, meals, done }} />
    </div>
  )
}
