// A saved meal to change: its name, its foods and their amounts (issue #308). Days it was logged on
// stay as they are; the meal plan logs it as it is now.
import { useState, type ChangeEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { diary } from '../store/useFood.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { uid } from '@forklift/core/format'
import { basisOf } from '../lib/food-amount.ts'
import { MACROS } from '../lib/food-day.ts'
import { macroLabel, macroNum } from '../lib/food-labels.ts'
import { useSavedMeals } from '../lib/food-queries.ts'
import { foodListPath } from '../lib/food-tabs.ts'
import { measuredBy } from '../lib/food-weights.ts'
import { computeRecipe, startOf } from '../lib/recipe.ts'
import { useFoodNames } from '../store/useFoodNames.ts'
import { useFoodWeights } from '../store/useFoodWeights.ts'
import { askDeleteMeal } from '../components/FoodLibraryMenu.tsx'
import EmptyState from '../components/EmptyState.tsx'
import { foodPickerSheet } from '../sheets.tsx'
import Icon from '../components/Icon.tsx'
import IngredientRow from '../components/IngredientRow.tsx'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import { Button, Section, TextField } from '../components/ui.tsx'
import type { Food, NutritionBasis, SavedMeal } from '@forklift/contract/food/types'
import './food.css'

const toast = (msg: string) => useUI.getState().toast(msg)

interface Item {
  key: string
  /** one the meal has already, by its place, or a food being added */
  from: { at: number } | { foodId: string }
  name: string
  brand: string | null
  basis: NutritionBasis
  foodId: string | null
  amount: number | null
  unit: string
}

function Editor({ m, leave }: { m: SavedMeal; leave: () => void }) {
  const [name, setName] = useState(m.name)
  const [busy, setBusy] = useState(false)
  const [items, setItems] = useState<Item[]>(() =>
    m.items.map((i, at) => ({
      key: `${at}`,
      from: { at },
      name: i.name,
      brand: null,
      basis: basisOf(i.snapshot),
      foodId: i.foodId,
      amount: i.amount,
      unit: i.unit
    }))
  )
  const { weights } = useFoodWeights()
  const add = (f: Food) =>
    setItems(s => [
      ...s,
      {
        key: uid(),
        from: { foodId: f.id },
        name: f.name,
        brand: f.brand,
        basis: basisOf(f),
        foodId: f.id,
        ...startOf(measuredBy(basisOf(f), weights.get(f.id)))
      }
    ])
  // a food it has keeps the numbers it was saved with; what they lack was maybe said since, or is right here
  const measured = items.map(i => ({
    ...i,
    basis: measuredBy(i.basis, weights.get(i.foodId ?? ''), 'at' in i.from)
  }))
  const sum = computeRecipe(measured, 1)
  const ready = !!name.trim() && items.length > 0 && items.every(i => i.amount && i.amount > 0) && sum !== 'unit'
  const save = async () => {
    setBusy(true)
    try {
      await diary.changeMeal(
        m.id,
        name.trim(),
        items.map(i => ({ ...i.from, amount: i.amount ?? 0, unit: i.unit }))
      )
      toast(t('Saved'))
      leave()
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Section footer={t('Days you logged it on stay as they are.')}>
        <div className="lrow food-form-row">
          <label className="lrow-m" htmlFor="sm-name">
            <span className="lrow-t">{t('Name')}</span>
          </label>
          <TextField
            id="sm-name"
            className="food-form-in"
            value={name}
            maxLength={80}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
          />
        </div>
      </Section>
      <Section title={t('Foods')}>
        {measured.map(i => (
          <IngredientRow
            key={i.key}
            i={i}
            onChange={p => setItems(s => s.map(x => (x.key === i.key ? { ...x, ...p } : x)))}
            onRemove={() => setItems(s => s.filter(x => x.key !== i.key))}
          />
        ))}
        <button type="button" className="lrow tap food-entry food-add-ing" onClick={() => foodPickerSheet(add)}>
          <span className="lrow-i">
            <Icon name="plus" />
          </span>
          <span className="lrow-m">
            <span className="lrow-t">{t('Add a food')}</span>
          </span>
        </button>
      </Section>
      {sum === 'unit' && (
        <p className="muted small food-note" role="alert">
          {t('An amount cannot be worked out in its unit. Pick another unit.')}
        </p>
      )}
      {sum && sum !== 'unit' && (
        <div className="card food-recipe-sum" aria-live="polite">
          <div className="food-amount-macros">
            {MACROS.map(code => {
              const v = sum.total[code]
              return (
                <div key={code}>
                  <b>
                    {(sum.flags[code] === 'partial' ? '≥ ' : '') + (typeof v === 'number' ? macroNum(code, v) : '–')}
                  </b>
                  <span className="muted small">{macroLabel(code)}</span>
                </div>
              )
            })}
          </div>
        </div>
      )}
      <div style={{ height: 8 }} />
      <Button variant="primary" onClick={() => void save()} disabled={busy || !ready}>
        {t('Save')}
      </Button>
      <div style={{ height: 10 }} />
      <Button variant="ghost" icon="trash" onClick={() => askDeleteMeal(m, leave)} disabled={busy}>
        {t('Delete')}
      </Button>
    </>
  )
}

export default function SavedMealEdit() {
  const nav = useNavigate()
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const back = foodListPath(params, 'meals')
  const { data: list, error, refetch } = useSavedMeals()
  useFoodNames() // its foods are shown by them
  // as it was opened: the list read again meanwhile does not move what is being changed
  const [opened, setOpened] = useState<SavedMeal | null>(null)
  const found = list?.find(m => m.id === id)
  if (!opened && found) setOpened(found)
  return (
    <div className="narrow food">
      <PageHeader back={back} from={t('Saved meals')} title={opened?.name ?? t('Saved meal')} />
      {error && !opened && <LoadError error={error} retry={() => void refetch()} />}
      {!list && !opened && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {list && !opened && <EmptyState icon="list" title={t('This saved meal is gone')} />}
      {opened && <Editor m={opened} leave={() => void nav(back, { replace: true })} />}
    </div>
  )
}
