// The shopping list (nutrition's shopping page): every food of
// the days planned ahead, logged there or put there by the meal plan, added up by weight or volume,
// for the next 3 or 7 days. Tick things off in the shop, or copy the list into a note. The sums are
// nutrition's (/diary/shopping); the ticks stay on this phone (lib/shopping-ticks.ts).
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum, todayISO } from '@forklift/core/format'
import { copyText } from '../lib/clipboard.ts'
import { realName, shownName } from '../lib/food-names.ts'
import { shoppingAmount, shoppingKey, shoppingRange, shoppingText } from '../lib/food-plan.ts'
import { trpc } from '../lib/query.ts'
import { readTicks, tick, toBuy } from '../lib/shopping-ticks.ts'
import EmptyState from '../components/EmptyState.tsx'
import Icon from '../components/Icon.tsx'
import { Button, Segmented } from '../components/ui.tsx'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import { useFoodPrefs } from '../store/useFood.ts'
import { useFoodNames } from '../store/useFoodNames.ts'
import { addDays } from '@forklift/core/time'
import './food.css'
import './food-numbers.css'

const toast = (msg: string) => useUI.getState().toast(msg)

export default function FoodShopping() {
  const nav = useNavigate()
  const today = todayISO()
  const system = useFoodPrefs().unitSystem
  const [range, setRange] = useState<3 | 7>(7)
  const days = shoppingRange(today, range)
  const {
    data: items,
    error,
    refetch
  } = useQuery(trpc.food.diary.shopping.queryOptions(days, { select: r => r.items }))
  const [done, setDone] = useState(() => readTicks(today))
  const { names } = useFoodNames()
  // the text leaves the app: it says what is on the package, not what only this person calls it
  const copy = async () => {
    const text = shoppingText(items ?? [], fmtNum, system)
    toast((await copyText(text)) ? t('List copied') : t('Could not copy the list.'))
  }

  return (
    <div className="narrow food">
      <PageHeader back="/food" from={t('Food')} title={t('Shopping list')}>
        {!!items?.length && (
          <div className="hdr-actions">
            <Button size="sm" variant="tinted" icon="copy" onClick={() => void copy()}>
              {t('Copy')}
            </Button>
          </div>
        )}
      </PageHeader>
      <Segmented
        className="fnum-seg"
        value={range}
        onChange={setRange}
        options={[
          { value: 3 as const, label: t('Next 3 days') },
          { value: 7 as const, label: t('Next 7 days') }
        ]}
      />
      {error && !items && <LoadError error={error} retry={() => void refetch()} />}
      {!items && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {items && !items.length && (
        <EmptyState
          icon="calendar"
          title={t('Nothing planned yet')}
          text={t(
            'Plan meals for the week, or go to tomorrow on the Food tab and add what you will eat. It shows up here, added up.'
          )}
        >
          <Button variant="tinted" icon="chevronRight" onClick={() => nav(`/food?date=${addDays(today, 1)}`)}>
            {t('Plan tomorrow')}
          </Button>
        </EmptyState>
      )}
      {!!items?.length && (
        <div className="sect-b fnum-shop">
          {items.map(i => {
            const k = shoppingKey(i)
            const open = toBuy(done, i, items, today)
            const on = !open
            const real = realName(names, i.foodId, i.name)
            return (
              <button
                key={k}
                type="button"
                className={'lrow tap fnum-row' + (on ? ' fnum-done' : '')}
                aria-pressed={on}
                onClick={() => setDone(tick(done, i, items, today, days.to))}
              >
                <span className={'fnum-box' + (on ? ' on' : '')} aria-hidden="true">
                  {on && <Icon name="check" />}
                </span>
                <span className="lrow-m">
                  <span className="lrow-t">{shownName(names, i.foodId, i.name)}</span>
                  {real && <span className="lrow-s">{real}</span>}
                </span>
                <span className="lrow-v fnum-v">{shoppingAmount(open ?? i, fmtNum, system)}</span>
              </button>
            )
          })}
        </div>
      )}
      <p className="muted small fnum-intro fnum-after">
        {t(
          'From tomorrow on: what you logged ahead and your meal plan. Weights as logged; check the fridge before the shop.'
        )}
      </p>
    </div>
  )
}
