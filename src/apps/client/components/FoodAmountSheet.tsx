// How much of a food, and in which meal: the sheet that logs a food from search, and changes or
// deletes an entry from the day. The numbers under the amount are worked out here
// (lib/food-amount.ts) so they follow the typing; the server works the entry out again as it saves.
// A catalogue food also offers this person's own portions ("my scoop"), saving the amount as one,
// and the star that makes it a favourite.
import { useState, type FormEvent } from 'react'
import { useUI } from '../store/useUI.ts'
import { addServing, removeServing, setFavourite, useFavourites, useServings } from '../lib/food-queries.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { convertAmount, equivalentOf, needsWeight, nutrientsFor, unitName, unitOptions } from '../lib/food-amount.ts'
import { ownServingOf, withOwnServings } from '../lib/food-shortcuts.ts'
import { realName, shownName } from '../lib/food-names.ts'
import { measuredBy, type VolumeWeight } from '../lib/food-weights.ts'
import { useShownNames } from '../store/useFoodNames.ts'
import { useFoodWeights } from '../store/useFoodWeights.ts'
import { MACROS } from '../lib/food-day.ts'
import { macroLabel, macroNum, mealLabel } from '../lib/food-labels.ts'
import type { Food, NutrientMap, NutritionBasis } from '@forklift/contract/food/types'
import { MoreButton, type ItemActions } from './FoodLibraryMenu.tsx'
import Icon from './Icon.tsx'
import { DetailsRow } from './FoodPictures.tsx'
import { PantryButton } from './PantryActions.tsx'
import QuickMark from './QuickMark.tsx'
import { Button, NumberField, TextField } from './ui.tsx'
import { VolumeWeightForm, saidText } from './VolumeWeight.tsx'

const toast = (msg: string) => useUI.getState().toast(msg)

export interface AmountChoice {
  amount: number
  unit: string
  meal: string
  /** what the unit is one of: the food's portions, with the person's own */
  basis: NutritionBasis
}

interface Props extends ItemActions {
  /** the food's real one: the sheet shows this person's own for `detailsOf`, if there is one */
  name: string
  brand?: string | null
  basis: NutritionBasis
  amount: number
  unit: string
  meal: string
  meals: { id: string; name: string }[]
  /** the main button: "Log" for a new entry, "Save" for a change */
  action: string
  onSave: (c: AmountChoice) => Promise<void>
  /** a quick entry, marked with a bolt */
  quick?: boolean
  /** a logged recipe: opens what went into it */
  onIngredients?: (() => void) | undefined
  /** the catalogue food it is, for own portions */
  foodId?: string | null
  /** the catalogue food, to mark as a favourite from here */
  favourite?: Food | null
  /** the food it is, when it has a page of its own; `foodId` if not given */
  detailsOf?: string | null | undefined
  /** something logged before: it keeps the numbers it was logged with, and only what they lack is asked */
  kept?: boolean
  close: () => void
}

/** "Save 32 g as my portion", or forget the own portion picked. */
function OwnPortion({
  foodId,
  basis,
  amount,
  unit,
  onSaved,
  onForgot
}: {
  foodId: string
  basis: NutritionBasis
  amount: number | null
  unit: string
  onSaved: (unit: string) => void
  onForgot: () => void
}) {
  const servings = useServings().data ?? []
  const [naming, setNaming] = useState<string | null>(null)
  const own = ownServingOf(unit, servings)
  const eq = amount ? equivalentOf(basis, amount, unit) : null
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const label = naming?.trim()
    if (!label || !eq) return
    try {
      const s = await addServing({ foodId, label, quantity: eq.quantity, unit: eq.unit })
      setNaming(null)
      onSaved(`serving:${s.id}`)
      toast(t('Saved {0}', label))
    } catch (err) {
      toast((err as Error).message)
    }
  }
  if (naming !== null)
    return (
      <form className="food-portion" onSubmit={save}>
        <TextField
          autoFocus
          maxLength={40}
          value={naming}
          onChange={e => setNaming(e.target.value)}
          placeholder={t('My scoop, my bowl')}
          aria-label={t('Portion name')}
        />
        <Button size="sm" variant="tinted" type="submit" disabled={!naming.trim()}>
          {t('Save')}
        </Button>
        <Button size="sm" type="button" onClick={() => setNaming(null)}>
          {t('Cancel')}
        </Button>
      </form>
    )
  if (own)
    return (
      <Button
        size="xs"
        icon="trash"
        className="food-portion-btn"
        onClick={async () => {
          try {
            await removeServing(own.id)
            onForgot()
          } catch (err) {
            toast((err as Error).message)
          }
        }}
      >
        {t('Forget {0}', own.label)}
      </Button>
    )
  if (!eq) return null
  return (
    <Button size="xs" icon="plus" className="food-portion-btn" onClick={() => setNaming('')}>
      {t('Save {0} as my portion', `${fmtNum(eq.quantity)} ${eq.unit}`)}
    </Button>
  )
}

/**
 * What a volume of it weighs: the question, once an amount can't be worked out without it or when asked for;
 * else what was said, to change, or the way to say it.
 */
function Weigh({
  foodId,
  name,
  basis,
  unit,
  said,
  onLeft
}: {
  foodId: string
  name: string
  basis: NutritionBasis
  unit: string
  said: VolumeWeight | undefined
  /** not answered, or `forgotten`: the amount goes back to a unit that works, if this one does not any more */
  onLeft: (forgotten: boolean) => void
}) {
  const [asking, setAsking] = useState(false)
  if (asking || needsWeight(basis, unit))
    return (
      <VolumeWeightForm
        key={unit}
        foodId={foodId}
        name={name}
        basis={basis}
        said={said}
        picked={unit}
        done={how => {
          setAsking(false)
          if (how !== 'said') onLeft(how === 'forgotten')
        }}
      />
    )
  // the catalogue knows, or the label says both
  if (!said && basis.density) return null
  return (
    <Button size="xs" icon={said ? 'pencil' : 'scale'} className="food-portion-btn" onClick={() => setAsking(true)}>
      {said ? saidText(said) : basis.basisUnit === 'ml' ? t('Use grams') : t('Use cups or ml')}
    </Button>
  )
}

function Star({ food }: { food: Food }) {
  const favs = useFavourites().data
  const on = !!favs?.some(f => f.id === food.id)
  const flip = () =>
    setFavourite(food, !on).then(
      () => toast(on ? t('Removed from favourites') : t('Added to favourites')),
      e => toast((e as Error).message)
    )
  return (
    <button
      type="button"
      className={'iconbtn food-star' + (on ? ' on' : '')}
      aria-pressed={on}
      aria-label={t('Favourite')}
      onClick={flip}
      disabled={!favs}
    >
      <Icon name={on ? 'starFill' : 'star'} />
    </button>
  )
}

/** Which meal it goes into, when there is more than one. */
export function MealChips({
  meals,
  value,
  onChange,
  bare = false
}: {
  meals: { id: string; name: string }[]
  value: string
  onChange: (id: string) => void
  /** at the top, right under the title: needs no heading of its own */
  bare?: boolean
}) {
  if (meals.length < 2) return null
  return (
    <>
      {!bare && <div className="muted small food-amount-h">{t('Meal')}</div>}
      <div className={'chips' + (bare ? ' food-strip' : '')} role="group" aria-label={t('Meal')}>
        {meals.map(m => (
          <button
            key={m.id}
            type="button"
            className={'chip nocap' + (m.id === value ? ' on' : '')}
            aria-pressed={m.id === value}
            onClick={() => onChange(m.id)}
          >
            {mealLabel(m)}
          </button>
        ))}
      </div>
    </>
  )
}

/** What the amount comes to; a dash where that is not known. */
function Macros({ n }: { n: NutrientMap | null }) {
  return (
    <div className="food-amount-macros" aria-live="polite">
      {MACROS.map(code => {
        const v = n?.[code]
        return (
          <div key={code}>
            <b>{typeof v === 'number' ? macroNum(code, v) : '–'}</b>
            <span className="muted small">{macroLabel(code)}</span>
          </div>
        )
      })}
    </div>
  )
}

function UnitChips({
  units,
  value,
  onChange
}: {
  units: { value: string; label: string }[]
  value: string
  onChange: (unit: string) => void
}) {
  if (units.length < 2) return null
  return (
    <div className="chips" role="group" aria-label={t('Unit')}>
      {units.map(o => (
        <button
          key={o.value}
          type="button"
          className={'chip nocap' + (o.value === value ? ' on' : '')}
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** What it is measured by: the person's own portions, and what they said a volume of it weighs. */
function useMeasured({
  basis: b,
  foodId,
  detailsOf,
  kept
}: Pick<Props, 'basis' | 'foodId' | 'detailsOf'> & { kept: boolean }) {
  const servings = useServings(!!foodId).data
  const { weights, served } = useFoodWeights()
  const said = detailsOf ? weights.get(detailsOf) : undefined
  const basis = measuredBy(withOwnServings(b, foodId, servings ?? []), said, kept)
  // one logged with a weight of its own keeps that one
  const askable = !!detailsOf && served && basis.basisUnit !== 'serving' && !(kept && b.density)
  return { basis, said, askable }
}

function AmountSheet({
  name: given,
  brand,
  basis: b0,
  amount: a0,
  unit: u0,
  meal: m0,
  meals,
  action,
  onSave,
  quick,
  onEdit,
  onIngredients,
  onDelete,
  onDuplicate,
  onForget,
  foodId,
  favourite,
  detailsOf = foodId,
  kept = false,
  close
}: Props) {
  const names = useShownNames()
  const name = shownName(names, detailsOf, given)
  const about = [realName(names, detailsOf, given), brand].filter(Boolean).join(' · ')
  const [amount, setAmount] = useState<number | null>(a0)
  const [unit, setUnit] = useState(u0)
  const [meal, setMeal] = useState(m0)
  const [busy, setBusy] = useState(false)
  const { basis, said, askable } = useMeasured({ basis: b0, foodId, detailsOf, kept })
  const units = unitOptions(basis)
  // An entry logged in a unit this sheet does not offer keeps it as a choice.
  if (!units.some(o => o.value === unit)) units.unshift({ value: unit, label: unitName(unit) })
  const n = amount ? nutrientsFor(basis, amount, unit) : null
  const pickUnit = (to: string) => {
    setAmount(convertAmount(basis, amount, unit, to))
    setUnit(to)
  }
  // the way out of a unit that can't be worked out: what the food is measured in
  const useOwnUnit = (forgotten: boolean) => {
    if (!needsWeight(forgotten ? b0 : basis, unit)) return
    setAmount(100)
    setUnit(b0.basisUnit)
  }
  const save = async () => {
    if (!amount || amount <= 0) return
    setBusy(true)
    try {
      await onSave({ amount, unit, meal, basis })
      close()
    } catch (e) {
      useUI.getState().toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  // what else an entry can do; each of them is done with this sheet
  const then = (fn: () => void) => () => {
    close()
    fn()
  }
  return (
    <div className="food-amount">
      <div className="food-amount-top">
        <div>
          <h3>
            {name}
            {quick && <QuickMark />}
          </h3>
          {about && <div className="muted small">{about}</div>}
        </div>
        {favourite && <Star food={favourite} />}
        <MoreButton
          name={name}
          close={close}
          onEdit={onEdit}
          onDuplicate={onDuplicate}
          onForget={onForget}
          onDelete={onDelete}
        />
      </div>
      <div className="food-amount-row">
        <NumberField
          value={amount}
          onChange={(v: number | null) => setAmount(v)}
          nullable
          aria-label={t('Amount')}
          className="food-amount-n"
        />
        <span className="muted">{units.find(o => o.value === unit)?.label ?? unit}</span>
      </div>
      <UnitChips units={units} value={unit} onChange={pickUnit} />
      {askable && detailsOf && (
        <Weigh foodId={detailsOf} name={name} basis={basis} unit={unit} said={said} onLeft={useOwnUnit} />
      )}
      {foodId && !needsWeight(basis, unit) && (
        <OwnPortion
          foodId={foodId}
          basis={basis}
          amount={amount}
          unit={unit}
          onSaved={u => {
            setUnit(u)
            setAmount(1)
          }}
          onForgot={() => pickUnit(unitOptions(basis)[0]?.value ?? 'g')}
        />
      )}
      {favourite && <PantryButton food={favourite} />}
      {detailsOf && <DetailsRow foodId={detailsOf} close={close} />}
      {onIngredients && (
        <Button size="sm" variant="tinted" icon="list" className="food-portion-btn" onClick={then(onIngredients)}>
          {t('Change ingredients')}
        </Button>
      )}
      <Macros n={n} />
      <MealChips meals={meals} value={meal} onChange={setMeal} />
      <div style={{ height: 16 }} />
      <Button variant="primary" onClick={save} disabled={busy || !amount || amount <= 0 || !n}>
        {action}
      </Button>
    </div>
  )
}

export function foodAmountSheet(p: Omit<Props, 'close'>): void {
  useUI.getState().openSheet((close: () => void) => <AmountSheet {...p} close={close} />)
}
