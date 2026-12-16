// Adding to a meal of the diary: everything there is to log in one list (components/FoodList.tsx),
// with the ways in that are not a list above it: a barcode, a nutrition label, a quick entry, a meal
// described in words. What is logged from a sheet goes back to the day; a row's + stays here.
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { useDiaryDay } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { foodToday } from '@forklift/core/food-prefs'
import { categoryLabel } from '../lib/food-categories.ts'
import { dayFrom, mealFor } from '../lib/food-day.ts'
import { foodListPath } from '../lib/food-tabs.ts'
import { foodsCount, mealLabel } from '../lib/food-labels.ts'
import { describeSheet } from '../components/DescribeSheet.tsx'
import FoodList from '../components/FoodList.tsx'
import { startBarcode, startLabel } from '../components/FoodScan.ts'
import { quickEntrySheet } from '../components/QuickEntrySheet.tsx'
import Icon from '../components/Icon.tsx'
import { Button } from '../components/ui.tsx'
import './food.css'

const toast = (msg: string) => useUI.getState().toast(msg)

export default function FoodAdd() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const today = foodToday()
  const date = dayFrom(params.get('date'), today)
  const day = useDiaryDay(date) // the meals to log into
  const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
  const meal = mealFor(meals, params.get('meal'), new Date().getHours())
  const mealName = (id: string) => {
    const m = meals.find(x => x.id === id)
    return m ? mealLabel(m) : null
  }
  const into = mealName(meal)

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

  const quick = () =>
    quickEntrySheet({
      date,
      meal,
      meals,
      onLogged: (_n, m) => {
        const name = mealName(m)
        toast(name ? t('Added to {0}', name) : t('Added'))
        done()
      }
    })
  const describe = () =>
    describeSheet({
      date,
      meal,
      meals,
      onLogged: (n, m) => {
        const name = mealName(m)
        toast(t('Logged {0}', foodsCount(n)) + (name ? ` · ${name}` : ''))
        done()
      }
    })
  const label = new URLSearchParams({ log: '1', date, meal }).toString()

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
          <h1>{category ? categoryLabel(category) : into ? t('Add to {0}', into) : t('Add food')}</h1>
        </div>
      </div>
      <FoodList
        into={{ date, meal, meals, done }}
        top={
          <div className="food-actions food-ways">
            <Button
              size="sm"
              variant="tinted"
              icon="barcode"
              aria-label={t('Scan a barcode')}
              onClick={() => void startBarcode(nav, { date: params.get('date'), meal: params.get('meal') })}
            >
              {t('Barcode')}
            </Button>
            <Button
              size="sm"
              variant="tinted"
              icon="camera"
              aria-label={t('Scan a nutrition label')}
              onClick={e => startLabel(e.currentTarget, nav, `/food/foods/new?${label}`)}
            >
              {t('Label')}
            </Button>
            <Button size="sm" variant="tinted" icon="bolt" aria-label={t('Quick entry')} onClick={quick}>
              {t('Quick')}
            </Button>
            <Button size="sm" variant="tinted" icon="chat" aria-label={t('Describe your meal')} onClick={describe}>
              {t('Describe')}
            </Button>
          </div>
        }
      />
    </div>
  )
}
