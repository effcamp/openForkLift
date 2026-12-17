// The diary's add button (issue #336, components/Fab.tsx) and its ways to add. It starts on the meal
// the hour suggests; each way lets you pick another.
import { useLocation, useNavigate } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { useDiaryDay } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { foodToday } from '@forklift/core/food-prefs'
import { dayFrom, mealFor } from '../lib/food-day.ts'
import { foodsCount, mealLabel } from '../lib/food-labels.ts'
import { withinPlan } from '../lib/food-plan.ts'
import { describeSheet } from './DescribeSheet.tsx'
import { startBarcode, startLabel } from './FoodScan.ts'
import { quickEntrySheet } from './QuickEntrySheet.tsx'
import Fab, { type Way } from './Fab.tsx'

export default function FoodFab() {
  const nav = useNavigate()
  const { search } = useLocation()
  const today = foodToday()
  const date = withinPlan(dayFrom(new URLSearchParams(search).get('date'), today), today)
  const day = useDiaryDay(date) // the meals to log into

  const ways = (button: HTMLElement): Way[] => {
    const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
    const meal = mealFor(meals, null, new Date().getHours())
    const into = { date, meal, meals }
    const at = new URLSearchParams({ date, meal }).toString()
    const toast = (msg: string) => useUI.getState().toast(msg)
    const mealName = (id: string) => {
      const m = meals.find(x => x.id === id)
      return m ? mealLabel(m) : null
    }
    const go = (to: string) => void nav(to)
    return [
      { icon: 'magnifier', label: t('Search'), full: t('Search foods'), run: () => go(`/food/add?${at}`) },
      {
        icon: 'barcode',
        label: t('Barcode'),
        full: t('Scan a barcode'),
        run: () => void startBarcode(go, { date, meal })
      },
      {
        icon: 'camera',
        label: t('Label'),
        full: t('Scan a nutrition label'),
        run: () => startLabel(button, go, `/food/foods/new?log=1&${at}`)
      },
      {
        icon: 'bolt',
        label: t('Quick'),
        full: t('Quick entry'),
        run: () =>
          quickEntrySheet({
            ...into,
            onLogged: (_n, m) => {
              const name = mealName(m)
              toast(name ? t('Added to {0}', name) : t('Added'))
            }
          })
      },
      {
        icon: 'chat',
        label: t('Describe'),
        full: t('Describe your meal'),
        run: () =>
          describeSheet({
            ...into,
            onLogged: (n, m) => {
              const name = mealName(m)
              toast(t('Logged {0}', foodsCount(n)) + (name ? ` · ${name}` : ''))
            }
          })
      }
    ]
  }
  return <Fab label={t('Add to the diary')} ways={ways} />
}
