// How much of a food, and in which meal: the sheet that logs a food from search, and changes or
// deletes an entry from the day. The numbers under the amount are worked out here
// (lib/food-amount.ts) so they follow the typing; the server works the entry out again as it saves.
import { useState } from 'react'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.js'
import { convertAmount, nutrientsFor, unitOptions } from '../lib/food-amount.ts'
import { MACROS } from '../lib/food-day.ts'
import { macroLabel, mealLabel } from '../lib/food-labels.ts'
import type { NutritionBasis } from '../types/food.ts'
import { Button, NumberField } from './typed.ts'

export interface AmountChoice { amount: number; unit: string; meal: string }

interface Props {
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
  onDelete?: () => void
  close: () => void
}

function AmountSheet({ name, brand, basis, amount: a0, unit: u0, meal: m0, meals, action, onSave, onDelete, close }: Props) {
  const [amount, setAmount] = useState<number | null>(a0)
  const [unit, setUnit] = useState(u0)
  const [meal, setMeal] = useState(m0)
  const [busy, setBusy] = useState(false)
  const units = unitOptions(basis)
  // An entry logged in a unit this sheet does not offer (cups, ounces) keeps it as a choice.
  if (!units.some(o => o.value === unit)) units.unshift({ value: unit, label: unit })
  const n = amount ? nutrientsFor(basis, amount, unit) : null
  const pickUnit = (to: string) => { setAmount(convertAmount(basis, amount, unit, to)); setUnit(to) }
  const save = async () => {
    if (!amount || amount <= 0) return
    setBusy(true)
    try { await onSave({ amount, unit, meal }); close() }
    catch (e) { useUI.getState().toast((e as Error).message) }
    finally { setBusy(false) }
  }
  return <div className="food-amount">
    <h3>{name}</h3>
    {brand && <div className="muted small">{brand}</div>}
    <div className="food-amount-row">
      <NumberField value={amount} onChange={(v: number | null) => setAmount(v)} nullable aria-label={t('Amount')} className="food-amount-n" />
      <span className="muted">{units.find(o => o.value === unit)?.label ?? unit}</span>
    </div>
    {units.length > 1 && <div className="chips" role="group" aria-label={t('Unit')}>
      {units.map(o => <button key={o.value} type="button" className={'chip nocap' + (o.value === unit ? ' on' : '')} aria-pressed={o.value === unit} onClick={() => pickUnit(o.value)}>{o.label}</button>)}
    </div>}
    <div className="food-amount-macros" aria-live="polite">
      {MACROS.map(code => {
        const v = n?.[code]
        return <div key={code}><b>{typeof v === 'number' ? fmtNum(Math.round(v)) : '–'}</b><span className="muted small">{macroLabel(code)}</span></div>
      })}
    </div>
    {meals.length > 1 && <>
      <div className="muted small food-amount-h">{t('Meal')}</div>
      <div className="chips" role="group" aria-label={t('Meal')}>
        {meals.map(m => <button key={m.id} type="button" className={'chip nocap' + (m.id === meal ? ' on' : '')} aria-pressed={m.id === meal} onClick={() => setMeal(m.id)}>{mealLabel(m)}</button>)}
      </div>
    </>}
    <div style={{ height: 16 }} />
    <Button variant="primary" onClick={save} disabled={busy || !amount || amount <= 0 || !n}>{action}</Button>
    {onDelete && <><div style={{ height: 10 }} /><Button variant="ghost" icon="trash" onClick={() => { close(); onDelete() }}>{t('Delete')}</Button></>}
  </div>
}

export function foodAmountSheet(p: Omit<Props, 'close'>): void {
  useUI.getState().openSheet((close: () => void) => <AmountSheet {...p} close={close} />)
}
