// A quick entry: a name and the numbers off a menu or a packet, for the whole portion (nutrition's
// QuickSheet). Typing protein, carbs and fat with the energy left empty works the energy out
// (lib/food-shortcuts.ts). It is logged as an estimate, since nothing was weighed.
import { useState } from 'react'
import { useUI } from '../store/useUI.ts'
import { diary, useFoodPrefs } from '../store/useFood.ts'
import { energyIn, kcalTyped } from '@forklift/core/food-prefs'
import { t } from '@forklift/core/i18n'
import { MACROS } from '../lib/food-day.ts'
import { energyNum, energyText, macroLabel } from '../lib/food-labels.ts'
import { energyFromMacros, quickNutrients, quickOf, type QuickValues } from '../lib/food-shortcuts.ts'
import { Button, NumberField, TextField } from './ui.tsx'
import { MealChips } from './FoodAmountSheet.tsx'
import type { DiaryEntry } from '@forklift/contract/food/types'

const G_PER_OZ = 28.349523125

interface Props {
  date: string
  meal: string
  meals: { id: string; name: string }[]
  onLogged?: (name: string, meal: string) => void
  /** the quick entry to change, instead of logging a new one */
  entry?: DiaryEntry
  close: () => void
}

const EMPTY: QuickValues = { energy: null, protein: null, carbohydrate: null, fat: null }

function QuickEntry({ date, meal: m0, meals, onLogged, entry, close }: Props) {
  const [was] = useState(() => (entry ? quickOf(entry) : null))
  const [name, setName] = useState(was?.name ?? '')
  const [vals, setVals] = useState<QuickValues>(was?.values ?? EMPTY)
  // what the portion weighs, in grams; typed in ounces with imperial amounts
  const [weight, setWeight] = useState<number | null>(was?.weightG ?? null)
  const [meal, setMeal] = useState(m0)
  const [busy, setBusy] = useState(false)
  const nutrients = quickNutrients(vals)
  const worked = energyFromMacros(vals)
  // the energy is typed in kcal or kJ, as the settings say, and kept in kcal
  const { energyUnit: eu, unitSystem } = useFoodPrefs()
  const oz = unitSystem === 'imperial'
  const shown = (code: string, v: number | null) => (code === 'energy' && v != null ? Math.round(energyIn(v, eu)) : v)
  const kept = (code: string, v: number | null) => (code === 'energy' && v != null ? kcalTyped(v, eu) : v)
  const field = (code: (typeof MACROS)[number]) => (
    <label key={code} className="food-quick-f">
      <span className="muted small">
        {macroLabel(code)}
        {code === 'energy' ? '' : ' (g)'}
      </span>
      <NumberField
        className="field"
        value={shown(code, vals[code])}
        nullable
        onChange={(v: number | null) => setVals(s => ({ ...s, [code]: kept(code, v) }))}
        placeholder={code === 'energy' && worked != null ? energyNum(worked) : '–'}
        aria-label={macroLabel(code)}
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- opened to type a number off a menu: the energy is the one every menu has
        autoFocus={code === 'energy' && !entry}
      />
    </label>
  )
  const save = async () => {
    if (!nutrients) return
    // no name needed: "Quick entry" is a fine label for a number off a menu
    const label = name.trim() || t('Quick entry')
    const custom = { name: label, nutrients: { ...was?.rest, ...nutrients }, ...(weight ? { weightG: weight } : {}) }
    setBusy(true)
    try {
      if (entry) {
        await diary.update(entry, { amount: 1, unit: 'serving', mealSlot: meal, custom })
        close()
        return
      }
      await diary.add({
        date,
        mealSlot: meal,
        amount: 1,
        unit: 'serving',
        sourceKind: 'custom',
        estimated: true,
        custom
      })
      close()
      onLogged?.(label, meal)
    } catch (e) {
      useUI.getState().toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="food-quick">
      <h3>{entry ? t('Edit quick entry') : t('Quick entry')}</h3>
      <MealChips meals={meals} value={meal} onChange={setMeal} bare />
      <p className="muted small">
        {t(
          'The numbers for the whole portion, off a menu or a packet. Leave the energy empty to work it out from protein, carbs and fat.'
        )}
      </p>
      <TextField
        value={name}
        onChange={e => setName(e.target.value)}
        placeholder={t('Name (optional)')}
        aria-label={t('Name')}
        maxLength={200}
      />
      <div className="food-quick-grid">
        {field('energy')}
        <label className="food-quick-f">
          <span className="muted small">
            {t('Weight')} ({oz ? 'oz' : 'g'})
          </span>
          <NumberField
            className="field"
            value={weight != null && oz ? Math.round((weight / G_PER_OZ) * 100) / 100 : weight}
            nullable
            onChange={(v: number | null) => setWeight(v != null && oz ? v * G_PER_OZ : v)}
            placeholder={t('Optional')}
            aria-label={t('Weight')}
          />
        </label>
      </div>
      <div className="food-quick-grid three">{MACROS.filter(c => c !== 'energy').map(field)}</div>
      {worked != null && (
        <p className="muted small" aria-live="polite">
          {t('{0} from the macros', energyText(worked))}
        </p>
      )}
      <div style={{ height: 16 }} />
      <Button variant="primary" onClick={save} disabled={busy || !nutrients}>
        {entry ? t('Save') : t('Log')}
      </Button>
    </div>
  )
}

export function quickEntrySheet(p: Omit<Props, 'close'>): void {
  useUI.getState().openSheet((close: () => void) => <QuickEntry {...p} close={close} />)
}
