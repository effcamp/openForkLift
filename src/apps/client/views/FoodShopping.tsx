// The shopping list (nutrition's shopping page; root docs/WAVE3.md step 3, area 7): every food of
// the days planned ahead, added up by weight or volume, for the next 3 or 7 days. Tick things off
// in the shop, or copy the list into a note. The sums are nutrition's (/diary/shopping).
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { copyText } from '../lib/clipboard.ts'
import { shoppingAmount, shoppingKey, shoppingRange, shoppingText } from '../lib/food-plan.ts'
import { trpc } from '../lib/query.ts'
import { shiftDay } from '../lib/food-day.ts'
import EmptyState from '../components/EmptyState.tsx'
import Icon from '../components/Icon.tsx'
import { Button, Segmented } from '../components/ui.tsx'
import { foodToday } from '@forklift/core/food-prefs'
import { useFoodPrefs } from '../store/useFood.ts'
import './food.css'
import './food-numbers.css'

const toast = (msg: string) => useUI.getState().toast(msg)

export default function FoodShopping() {
  const nav = useNavigate()
  const today = foodToday()
  const system = useFoodPrefs().unitSystem
  const [range, setRange] = useState<3 | 7>(7)
  const {
    data: items,
    error,
    refetch
  } = useQuery(trpc.food.diary.shopping.queryOptions(shoppingRange(today, range), { select: r => r.items }))
  const [done, setDone] = useState<Set<string>>(new Set())
  const toggle = (k: string) =>
    setDone(s => {
      const n = new Set(s)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })
  const copy = async () => {
    const text = shoppingText(items ?? [], fmtNum, system)
    toast((await copyText(text)) ? t('List copied') : t('Could not copy the list.'))
  }

  return (
    <div className="narrow food">
      <div className="hdr">
        <button type="button" className="iconbtn" data-back="/food" onClick={() => nav('/food')} aria-label={t('Food')}>
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{t('Shopping list')}</h1>
        </div>
        {!!items?.length && (
          <div className="hdr-actions">
            <Button size="sm" variant="tinted" icon="copy" onClick={() => void copy()}>
              {t('Copy')}
            </Button>
          </div>
        )}
      </div>
      <Segmented
        className="fnum-seg"
        value={range}
        onChange={setRange}
        options={[
          { value: 3 as const, label: t('Next 3 days') },
          { value: 7 as const, label: t('Next 7 days') }
        ]}
      />
      {error && !items && (
        <div className="card food-error">
          <div>{error.message}</div>
          <div style={{ height: 10 }} />
          <Button size="sm" icon="reset" onClick={() => void refetch()}>
            {t('Try again')}
          </Button>
        </div>
      )}
      {!items && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {items && !items.length && (
        <EmptyState
          icon="calendar"
          title={t('Nothing planned yet')}
          text={t('Go to tomorrow on the Food tab and add what you will eat. It shows up here, added up.')}
        >
          <Button variant="tinted" icon="chevronRight" onClick={() => nav(`/food?date=${shiftDay(today, 1)}`)}>
            {t('Plan tomorrow')}
          </Button>
        </EmptyState>
      )}
      {!!items?.length && (
        <div className="sect-b fnum-shop">
          {items.map(i => {
            const k = shoppingKey(i)
            const on = done.has(k)
            return (
              <button
                key={k}
                type="button"
                className={'lrow tap fnum-row' + (on ? ' fnum-done' : '')}
                aria-pressed={on}
                onClick={() => toggle(k)}
              >
                <span className={'fnum-box' + (on ? ' on' : '')} aria-hidden="true">
                  {on && <Icon name="check" />}
                </span>
                <span className="lrow-m">
                  <span className="lrow-t">{i.name}</span>
                </span>
                <span className="lrow-v fnum-v">{shoppingAmount(i, fmtNum, system)}</span>
              </button>
            )
          })}
        </div>
      )}
      <p className="muted small fnum-intro fnum-after">
        {t('Planned meals count when their day comes. Raw weights as logged; check the fridge before the shop.')}
      </p>
    </div>
  )
}
