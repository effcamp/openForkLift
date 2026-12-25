// One product, as a barcode found it or as it was just added from its label: its name, where
// it comes from, Open Food Facts' Nutri-Score and NOVA, its values per 100, and Log, which opens
// the amount sheet (FoodAmountSheet.tsx) and logs it into the day.
import { t } from '@forklift/core/i18n'
import { basisOf, defaultAmount, nutrientsFor } from '../lib/food-amount.ts'
import { realName, shownName } from '../lib/food-names.ts'
import { novaOf, nutriScoreOf } from '../lib/food-barcode.ts'
import { MACROS } from '../lib/food-day.ts'
import { macroLabel, macroNum, mealLabel } from '../lib/food-labels.ts'
import { diary } from '../store/useFood.ts'
import { useShownNames } from '../store/useFoodNames.ts'
import { basisNow } from '../store/useFoodWeights.ts'
import { useUI } from '../store/useUI.ts'
import { foodAmountSheet } from './FoodAmountSheet.tsx'
import { DetailsRow } from './FoodPictures.tsx'
import { PantryButton, usedUpAction } from './PantryActions.tsx'
import { Button } from './ui.tsx'
import type { Food, NewEntry } from '@forklift/contract/food/types'
import '../views/food-barcode.css'

const NOVA: Record<1 | 2 | 3 | 4, () => string> = {
  1: () => t('unprocessed'),
  2: () => t('kitchen ingredient'),
  3: () => t('processed'),
  4: () => t('ultra-processed')
}

/** Where a product's values come from, in words; null for a source with nothing to say. */
export function sourceLabel(f: Food): string | null {
  if (f.source === 'off') return t('From Open Food Facts')
  if (f.source === 'user') return f.copyOf ? t('Your version') : t('Added by you')
  if (f.source === 'usda') return 'USDA'
  return null
}

export function ScoreBadges({ scores }: { scores: Food['scores'] }) {
  const ns = nutriScoreOf(scores)
  const nova = novaOf(scores)
  if (!ns && !nova) return null
  return (
    <div className="food-scores">
      {ns && <span className={'food-score ns-' + ns}>{t('Nutri-Score {0}', ns.toUpperCase())}</span>}
      {nova && (
        <span className={'food-score nova-' + nova}>
          {t('NOVA {0}', String(nova))} · {NOVA[nova]()}
        </span>
      )}
    </div>
  )
}

/** Its energy and macros per 100 g or ml, or per serving where that is all there is. */
export function Per100({ food }: { food: Food }) {
  const b = basisOf(food)
  const serving = b.basisUnit === 'serving'
  const per = nutrientsFor(b, serving ? 1 : 100, b.basisUnit)
  if (!per) return null
  return (
    <>
      <div className="muted small food-amount-h">{serving ? t('Per serving') : t('Per 100 {0}', b.basisUnit)}</div>
      <div className="food-amount-macros">
        {MACROS.map(code => {
          const v = per[code]
          return (
            <div key={code}>
              <b>{typeof v === 'number' ? macroNum(code, v) : '–'}</b>
              <span className="muted small">{macroLabel(code)}</span>
            </div>
          )
        })}
      </div>
    </>
  )
}

/** The product, and its button: Log, or what `action` says (adding it to a recipe or the pantry). */
export function ProductCard({ food, onLog, action }: { food: Food; onLog: () => void; action?: string }) {
  const names = useShownNames()
  const scored = !!(nutriScoreOf(food.scores) || novaOf(food.scores))
  return (
    <>
      <div className="card food-product">
        <h2 className="food-product-n">{shownName(names, food.id, food.name)}</h2>
        <div className="muted small">
          {[realName(names, food.id, food.name), food.brand, sourceLabel(food)].filter(Boolean).join(' · ')}
        </div>
        <ScoreBadges scores={food.scores} />
        <Per100 food={food} />
        <div style={{ height: 12 }} />
        <Button variant="primary" onClick={onLog}>
          {action ?? t('Log')}
        </Button>
        {!action && (
          <div className="food-product-more">
            <PantryButton food={food} large />
            {food.id && <DetailsRow foodId={food.id} />}
          </div>
        )}
      </div>
      {scored && (
        <p className="muted small food-note">
          {t(
            'Nutri-Score and NOVA come from Open Food Facts. Nutri-Score runs from A, the best, to E; NOVA from 1, unprocessed, to 4, ultra-processed.'
          )}
        </p>
      )}
    </>
  )
}

/**
 * Opens the amount sheet for a product and logs it. A product with no id (a provider whose data
 * may not be stored) is logged from its own values.
 */
export function logProduct(
  f: Food,
  ctx: { date: string; meal: string; meals: { id: string; name: string }[]; done: () => void }
): void {
  const b = basisOf(f)
  const start = defaultAmount(basisNow(f))
  foodAmountSheet({
    name: f.name,
    brand: f.brand,
    basis: b,
    amount: start.amount,
    unit: start.unit,
    detailsOf: f.id,
    meal: ctx.meal,
    meals: ctx.meals,
    action: t('Log'),
    onSave: async c => {
      const base: NewEntry = { date: ctx.date, mealSlot: c.meal, amount: c.amount, unit: c.unit, sourceKind: 'barcode' }
      const entry: NewEntry = f.id
        ? { ...base, foodId: f.id }
        : {
            ...base,
            snapshot: {
              name: f.name,
              brand: f.brand,
              source: f.source,
              basisUnit: f.basisUnit,
              nutrients: f.nutrients,
              servings: f.servings ?? [],
              defaultServingId: f.defaultServingId ?? null,
              license: f.license ?? null,
              attribution: f.attribution ?? null
            }
          }
      await diary.add(entry, f.name, f.id ? c.basis : b)
      const m = ctx.meals.find(x => x.id === c.meal)
      const used = usedUpAction(f)
      useUI
        .getState()
        .toast(
          m ? t('Added to {0}', mealLabel(m)) : t('Added'),
          used && { action: used.label, icon: used.icon, onAction: used.run }
        )
      ctx.done()
    }
  })
}
