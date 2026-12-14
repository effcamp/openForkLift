// A quick entry: a name and the numbers off a menu or a packet, for the whole portion (nutrition's
// QuickSheet). Typing protein, carbs and fat with the energy left empty works the energy out
// (lib/food-shortcuts.ts). It is logged as an estimate, since nothing was weighed.
import { useState } from 'react'
import { useUI } from '../store/useUI.js'
import { useFood, useFoodPrefs } from '../store/useFood.ts'
import { energyIn, kcalFrom } from '../lib/food-prefs.ts'
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.js'
import { MACROS } from '../lib/food-day.ts'
import { energyNum, energyText, macroLabel } from '../lib/food-labels.ts'
import { energyFromMacros, quickNutrients, type QuickValues } from '../lib/food-shortcuts.ts'
import { Button, NumberField, TextField } from './typed.ts'
import { MealChips } from './FoodAmountSheet.tsx'

interface Props {
  date: string
  meal: string
  meals: { id: string; name: string }[]
  onLogged: (name: string, meal: string) => void
  close: () => void
}

function QuickEntry({ date, meal: m0, meals, onLogged, close }: Props) {
  const [name, setName] = useState('')
  const [vals, setVals] = useState<QuickValues>({ energy: null, protein: null, carbohydrate: null, fat: null })
  const [meal, setMeal] = useState(m0)
  const [busy, setBusy] = useState(false)
  const nutrients = quickNutrients(vals)
  const worked = energyFromMacros(vals)
  // the energy is typed in kcal or kJ, as the settings say, and kept in kcal
  const eu = useFoodPrefs().energyUnit
  const shown = (code: string, v: number | null) => (code === 'energy' && v != null ? Math.round(energyIn(v, eu)) : v)
  const kept = (code: string, v: number | null) => (code === 'energy' && v != null ? kcalFrom(v, eu) : v)
  const save = async () => {
    if (!nutrients) return
    // no name needed: "Quick entry" is a fine label for a number off a menu
    const label = name.trim() || t('Quick entry')
    setBusy(true)
    try {
      await useFood.getState().add({
        date,
        mealSlot: meal,
        amount: 1,
        unit: 'serving',
        sourceKind: 'custom',
        estimated: true,
        custom: { name: label, nutrients }
      })
      close()
      onLogged(label, meal)
    } catch (e) {
      useUI.getState().toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="food-quick">
      <h3>{t('Quick entry')}</h3>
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
        {MACROS.map(code => (
          <label key={code} className="food-quick-f">
            <span className="muted small">
              {macroLabel(code)}
              {code === 'energy' ? '' : ' (g)'}
            </span>
            <NumberField
              value={shown(code, vals[code])}
              nullable
              onChange={(v: number | null) => setVals(s => ({ ...s, [code]: kept(code, v) }))}
              placeholder={code === 'energy' && worked != null ? energyNum(worked) : '–'}
              aria-label={macroLabel(code)}
            />
          </label>
        ))}
      </div>
      {worked != null && (
        <p className="muted small" aria-live="polite">
          {t('{0} from the macros', energyText(worked))}
        </p>
      )}
      <MealChips meals={meals} value={meal} onChange={setMeal} />
      <div style={{ height: 16 }} />
      <Button variant="primary" onClick={save} disabled={busy || !nutrients}>
        {t('Log')}
      </Button>
    </div>
  )
}

export function quickEntrySheet(p: Omit<Props, 'close'>): void {
  useUI.getState().openSheet((close: () => void) => <QuickEntry {...p} close={close} />)
}
