// Track: one button on the Food tab for everything that can be logged (FEATURES.md §8, nutrition's
// AddSheet, rebuilt): a food into the meal the hour suggests, a barcode, a quick entry, a meal
// described in words, a drink or a supplement. Each opens the screen or sheet that already does it.
import { menuSheet } from '../sheets.tsx'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { barcodePath, canScan, scanFoodBarcode } from '../lib/food-scan.ts'
import { askPhoto, keepPhoto } from '../lib/label-scan.ts'
import { foodsCount, mealLabel } from '../lib/food-labels.ts'
import { mealFor } from '../lib/food-day.ts'
import { quickEntrySheet } from './QuickEntrySheet.tsx'
import { describeSheet } from './DescribeSheet.tsx'
import { drinkSheet } from './FoodWater.tsx'

type Nav = (to: string) => void
const toast = (msg: string) => useUI.getState().toast(msg)

/** The barcode: scanned in the app, typed on the web (views/FoodBarcode.tsx). */
export async function startBarcode(nav: Nav, ctx: { date: string | null; meal: string | null }): Promise<void> {
  if (!canScan()) {
    nav(barcodePath(null, ctx))
    return
  }
  try {
    const s = await scanFoodBarcode()
    if (s) nav(barcodePath(s.code, { ...ctx, format: s.format }))
  } catch (e) {
    // a scanner that will not start still leaves typing the code
    toast((e as Error).message)
    nav(barcodePath(null, ctx))
  }
}

/** The label of a food nobody has: photographed first, then the form opens and reads it. Without a
 *  photo the form opens too: there a photo can be chosen, or the label typed. */
export async function startLabel(nav: Nav, to: string): Promise<void> {
  const photo = await askPhoto('camera', to)
  if (photo) keepPhoto(photo)
  nav(to)
}

export function trackSheet({
  date,
  meals,
  nav,
  hour = new Date().getHours()
}: {
  date: string
  meals: { id: string; name: string }[]
  nav: Nav
  hour?: number
}): void {
  const meal = mealFor(meals, null, hour)
  const name = mealLabel(meals.find(m => m.id === meal) ?? { id: meal, name: meal })
  const logged = (text: string) => toast(text)
  menuSheet({
    title: t('Track'),
    items: [
      {
        icon: 'apple',
        label: t('Food'),
        sub: t('Into {0}', name),
        onClick: () => nav(`/food/add?date=${date}&meal=${encodeURIComponent(meal)}`)
      },
      {
        icon: 'barcode',
        label: t('Scan a barcode'),
        onClick: () => {
          void startBarcode(nav, { date, meal })
        }
      },
      {
        icon: 'camera',
        label: t('Scan a nutrition label'),
        sub: t('Adds a new food'),
        onClick: () => {
          void startLabel(nav, `/food/foods/new?log=1&date=${date}&meal=${encodeURIComponent(meal)}`)
        }
      },
      {
        icon: 'bolt',
        label: t('Quick entry'),
        onClick: () => quickEntrySheet({ date, meal, meals, onLogged: n => logged(t('Logged {0}', n)) })
      },
      {
        icon: 'chat',
        label: t('Describe your meal'),
        onClick: () => describeSheet({ date, meal, meals, onLogged: n => logged(t('Logged {0}', foodsCount(n))) })
      },
      { icon: 'glass', label: t('Drink'), onClick: () => drinkSheet(date) },
      { icon: 'pill', label: t('Supplement'), onClick: () => nav('/food/supplements') }
    ]
  })
}
