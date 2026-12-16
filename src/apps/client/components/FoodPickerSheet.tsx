// A search that returns one food: a recipe's ingredient (nutrition's FoodPicker). Opens with the
// words of a recipe line that found no food, so a tap or two places it.
import { useState, type ChangeEvent } from 'react'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { basisOf, defaultAmount, nutrientsFor, amountLabel } from '../lib/food-amount.ts'
import { useFoodPages } from '../lib/food-queries.ts'
import { useSettled } from '../lib/use-settled.ts'
import EmptyState from './EmptyState.tsx'
import { SearchField } from './ui.tsx'
import type { Food } from '@forklift/contract/food/types'
import { energyNum } from '../lib/food-labels.ts'

const SEARCH_DELAY_MS = 250

function Picker({ initial, onPick, close }: { initial: string; onPick: (f: Food) => void; close: () => void }) {
  const [q, setQ] = useState(initial)
  const query = useSettled(q.trim(), SEARCH_DELAY_MS)
  const enabled = query.length >= 2 && q.trim().length >= 2
  // an ingredient is not one of the person's searches: not kept among them
  const found = useFoodPages({ q: query, pageSize: 15 }, { enabled })
  const items = enabled ? found.items : undefined
  return (
    <div className="food-picker">
      <h3>{t('Add an ingredient')}</h3>
      {/* .picker-search: the field stays at the top while the sheet, the only thing that scrolls, moves under it */}
      <div className="picker-search">
        <SearchField
          value={q}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setQ(e.target.value)}
          onClear={() => setQ('')}
          placeholder={t('Search foods')}
          aria-label={t('Search foods')}
          autoFocus
          enterKeyHint="search"
        />
      </div>
      {found.error && <div className="muted small food-note">{found.error.message}</div>}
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
