// A search that returns one food: a recipe's ingredient (nutrition's FoodPicker). Opens with the
// words of a recipe line that found no food, so a tap or two places it.
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useUI } from '../store/useUI.ts'
import { t } from '../lib/i18n.ts'
import { fmtNum } from '../lib/format.ts'
import { basisOf, defaultAmount, nutrientsFor, amountLabel } from '../lib/food-amount.ts'
import { findIngredient } from '../lib/food-library-api.ts'
import EmptyState from './EmptyState.tsx'
import { SearchField } from './ui.tsx'
import type { Food } from '../types/food.ts'
import { energyNum } from '../lib/food-labels.ts'

const SEARCH_DELAY_MS = 250

function Picker({ initial, onPick, close }: { initial: string; onPick: (f: Food) => void; close: () => void }) {
  const [q, setQ] = useState(initial)
  const [items, setItems] = useState<Food[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const asked = useRef(0)
  useEffect(() => {
    const query = q.trim()
    if (query.length < 2) {
      setItems(null)
      return
    }
    const n = ++asked.current
    const timer = setTimeout(() => {
      findIngredient(query).then(
        r => {
          if (n === asked.current) {
            setItems(r)
            setError(null)
          }
        },
        e => {
          if (n === asked.current) setError((e as Error).message)
        }
      )
    }, SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [q])
  return (
    <div className="food-picker">
      <h3>{t('Add an ingredient')}</h3>
      <div style={{ height: 10 }} />
      <SearchField
        value={q}
        onChange={(e: ChangeEvent<HTMLInputElement>) => setQ(e.target.value)}
        onClear={() => setQ('')}
        placeholder={t('Search foods')}
        aria-label={t('Search foods')}
        autoFocus
        enterKeyHint="search"
      />
      <div style={{ height: 10 }} />
      {error && <div className="muted small food-note">{error}</div>}
      {items && items.length === 0 && (
        <EmptyState icon="magnifier" title={t('No foods found')} text={t('Try fewer or other words.')} />
      )}
      {items && items.length > 0 && (
        <div className="sect-b food-picker-list">
          {items.map(f => {
            const b = basisOf(f)
            const s = defaultAmount(b)
            const kcal = nutrientsFor(b, s.amount, s.unit)?.energy
            return (
              <button
                key={f.id}
                type="button"
                className="lrow tap food-entry"
                onClick={() => {
                  close()
                  onPick(f)
                }}
              >
                <span className="lrow-m">
                  <span className="lrow-t">{f.name}</span>
                  <span className="lrow-s">
                    {[f.brand, amountLabel(b, s.amount, s.unit, fmtNum)].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="lrow-v">{typeof kcal === 'number' ? energyNum(kcal) : '–'}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function foodPickerSheet(onPick: (f: Food) => void, initial = ''): void {
  useUI.getState().openSheet((close: () => void) => <Picker initial={initial} onPick={onPick} close={close} />)
}
