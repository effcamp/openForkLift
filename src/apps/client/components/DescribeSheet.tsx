// Describe your meal: "2 eggs, a banana and 200 g skyr". The server splits it into foods and
// matches each with the catalogue's own search (nutrition's /foods/describe, no AI, nothing leaves
// the server); the list shows what it found, to tick, change the amount, and log all at once.
import { useState } from 'react'
import { useUI } from '../store/useUI.ts'
import { diary } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { trpcClient } from '../lib/trpc.ts'
import { energyNum, energyText, foodsCount } from '../lib/food-labels.ts'
import { basisOf, unitName, unitOptions } from '../lib/food-amount.ts'
import { describedItems, describedNutrients, describedTotal, type DescribedItem } from '../lib/food-shortcuts.ts'
import { Button, Check, NumberField, TextArea } from './ui.tsx'
import { MealChips } from './FoodAmountSheet.tsx'

interface Props {
  date: string
  meal: string
  meals: { id: string; name: string }[]
  onLogged: (n: number, meal: string) => void
  close: () => void
}

const unitLabel = (i: DescribedItem) =>
  (i.food ? unitOptions(basisOf(i.food)).find(o => o.value === i.unit)?.label : null) ?? unitName(i.unit)

function Describe({ date, meal: m0, meals, onLogged, close }: Props) {
  const [text, setText] = useState('')
  const [items, setItems] = useState<DescribedItem[] | null>(null)
  const [meal, setMeal] = useState(m0)
  const [busy, setBusy] = useState(false)
  const toast = (msg: string) => useUI.getState().toast(msg)
  const find = async () => {
    setBusy(true)
    try {
      setItems(describedItems((await trpcClient.food.foods.describe.mutate({ text: text.trim() })).items))
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const set = (key: string, p: Partial<DescribedItem>) =>
    setItems(s => s?.map(x => (x.key === key ? { ...x, ...p } : x)) ?? s)
  const { chosen, kcal, atLeast } = describedTotal(items ?? [])
  const logAll = async () => {
    setBusy(true)
    try {
      await diary.addMany(
        chosen.map(i => ({
          date,
          mealSlot: meal,
          foodId: i.food!.id,
          amount: i.amount!,
          unit: i.unit,
          sourceKind: 'search' as const
        })),
        chosen.map(i => i.food!.name)
      )
      close()
      onLogged(chosen.length, meal)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="food-describe">
      <h3>{t('Describe your meal')}</h3>
      <TextArea
        autoFocus
        value={text}
        onChange={e => {
          setText(e.target.value)
          setItems(null)
        }}
        rows={3}
        placeholder={t('2 eggs, a banana and 200 g skyr')}
        aria-label={t('Describe your meal')}
      />
      <p className="muted small">
        {t('Write what you ate, with amounts where you know them. Each part is looked up in the food search.')}
      </p>
      {!items && (
        <Button variant="tinted" onClick={find} disabled={busy || text.trim().length < 2}>
          {busy ? t('Loading…') : t('Find foods')}
        </Button>
      )}
      {items && (
        <>
          <div className="sect-b food-describe-list" role="list" aria-label={t('Found')}>
            {items.map(i =>
              i.food ? (
                <div key={i.key} className="lrow food-describe-row" role="listitem">
                  <Check checked={i.on} onChange={v => set(i.key, { on: v })} label={i.food.name} />
                  <span className="lrow-m">
                    <span className="lrow-t">{i.food.name}</span>
                    <span className="lrow-s">“{i.line}”</span>
                    <span className="food-describe-amt">
                      <NumberField
                        value={i.amount}
                        nullable
                        onChange={(v: number | null) => set(i.key, { amount: v })}
                        aria-label={t('Amount')}
                        className="food-describe-n"
                      />
                      <span className="muted small">{unitLabel(i)}</span>
                    </span>
                  </span>
                  <span className="lrow-v">
                    {(() => {
                      const e = describedNutrients(i)?.energy
                      return typeof e === 'number' ? energyNum(e) : '–'
                    })()}
                  </span>
                </div>
              ) : (
                <div key={i.key} className="lrow" role="listitem">
                  <span className="lrow-m">
                    <span className="lrow-t muted">{t('Nothing found for “{0}”', i.line)}</span>
                    <span className="lrow-s">{t('Search for it on its own.')}</span>
                  </span>
                </div>
              )
            )}
          </div>
          <MealChips meals={meals} value={meal} onChange={setMeal} />
          <div style={{ height: 16 }} />
          <Button variant="primary" onClick={logAll} disabled={busy || !chosen.length}>
            {t('Log {0} · {1}', foodsCount(chosen.length), (atLeast ? '≥ ' : '') + energyText(kcal))}
          </Button>
        </>
      )}
    </div>
  )
}

export function describeSheet(p: Omit<Props, 'close'>): void {
  useUI.getState().openSheet((close: () => void) => <Describe {...p} close={close} />)
}
