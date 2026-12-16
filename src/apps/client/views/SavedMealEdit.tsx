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
import { computeRecipe, startOf } from '../lib/recipe.ts'
import { confirmSheet } from '../sheets.tsx'
import EmptyState from '../components/EmptyState.tsx'
import { foodPickerSheet } from '../components/FoodPickerSheet.tsx'
import Icon from '../components/Icon.tsx'
import IngredientRow from '../components/IngredientRow.tsx'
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
      amount: i.amount,
      unit: i.unit
    }))
  )
  const add = (f: Food) =>
    setItems(s => [
      ...s,
      { key: uid(), from: { foodId: f.id }, name: f.name, brand: f.brand, basis: basisOf(f), ...startOf(basisOf(f)) }
    ])
  const sum = computeRecipe(items, 1)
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
  const remove = () =>
    confirmSheet({
      title: t('Delete the saved meal “{0}”?', m.name),
      message: t('Days you logged it on keep their foods.'),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: async () => {
        try {
          await diary.removeMeal(m.id)
          toast(t('Deleted'))
          leave()
        } catch (e) {
          toast((e as Error).message)
        }
      }
    })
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
        {items.map(i => (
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
      <Button variant="ghost" icon="trash" onClick={remove} disabled={busy}>
        {t('Delete')}
      </Button>
    </>
  )
}

export default function SavedMealEdit() {
  const nav = useNavigate()
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const back = '/food/add?' + (params.toString() || 'view=meals')
  const { data: list, error } = useSavedMeals()
  // as it was opened: the list read again meanwhile does not move what is being changed
  const [opened, setOpened] = useState<SavedMeal | null>(null)
  const found = list?.find(m => m.id === id)
  if (!opened && found) setOpened(found)
  return (
    <div className="narrow food">
      <div className="hdr">
        <button
          type="button"
          className="iconbtn"
          data-back={back}
          onClick={() => void nav(back)}
          aria-label={t('Saved meals')}
        >
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{opened?.name ?? t('Saved meal')}</h1>
        </div>
      </div>
      {error && !opened && <div className="card food-error">{error.message}</div>}
      {!list && !opened && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {list && !opened && <EmptyState icon="list" title={t('This saved meal is gone')} />}
      {opened && <Editor m={opened} leave={() => void nav(back, { replace: true })} />}
    </div>
  )
}
