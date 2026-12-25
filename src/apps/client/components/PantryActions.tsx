// What can be done with the pantry from anywhere a food is shown (docs/design/PANTRY.md): put it in,
// and say it is used up. Each says so with Undo and asks nothing.
import { t } from '@forklift/core/i18n'
import { shortName } from '../lib/food-name.ts'
import { namesNow } from '../store/useFoodNames.ts'
import { pantry, pantryHas, pantryPlace, usePantry } from '../store/usePantry.ts'
import { useUI } from '../store/useUI.ts'
import { Button } from './ui.tsx'
import type { Food } from '@forklift/contract/food/types'

const { getState: ui } = useUI
const says = (e: unknown) => ui().toast((e as Error).message)

/** Runs one change and says it, with the way back. */
function change(run: Promise<unknown>, said: string, back: () => Promise<unknown>): void {
  ui().toast(said, { action: t('Undo'), onAction: () => void back().catch(says) })
  run.catch(says)
}

export function putInPantry(food: Food): void {
  const was = pantryPlace({ food })
  // a barcode nobody knew becomes this food: that is news
  if (was === 'home' && pantryHas(food))
    return ui().toast(t('Already in your pantry: {0}', shortName(food, namesNow())))
  change(pantry.put({ food }), t('Put away {0}', shortName(food, namesNow())), () =>
    was === 'usedUp' ? pantry.usedUp({ food }) : pantry.forget({ food })
  )
}
export function markUsedUp(food: Food): void {
  change(pantry.usedUp({ food }), t('Used up {0}', shortName(food, namesNow())), () => pantry.put({ food }))
}
/** Off the list for good, with what is used up too. */
export function removeFromPantry(food: Food): void {
  const was = pantryPlace({ food })
  change(pantry.forget({ food }), t('Removed from the pantry'), async () => {
    await pantry.put({ food })
    if (was === 'usedUp') await pantry.usedUp({ food })
  })
}

/** Beside Undo once something was logged, for what is at home: the last of it may be eaten. */
export const usedUpAction = (food: Food | undefined) =>
  food?.id && pantryPlace({ food }) === 'home'
    ? { label: t('Used up'), icon: 'check', run: () => markUsedUp(food) }
    : undefined

/** Puts a food in the pantry, or says it is used up when it is there. */
export function PantryButton({ food, large = false }: { food: Food; large?: boolean }) {
  const { rows, known } = usePantry()
  if (!food.id || (!known && !rows.length)) return null
  const home = rows.some(r => r.food?.id === food.id && !r.usedUpAt)
  return (
    <Button
      {...(large ? { variant: 'tinted' } : { size: 'xs', className: 'food-portion-btn' })}
      icon={home ? 'check' : 'jar'}
      onClick={() => (home ? markUsedUp(food) : putInPantry(food))}
    >
      {home ? t('Used up') : t('Add to pantry')}
    </Button>
  )
}
