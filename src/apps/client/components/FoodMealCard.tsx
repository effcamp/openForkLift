// A meal of the diary (and the day's drinks) as a card: one line with its number of foods, its
// macros and energy, and under it the foods once it is opened. The line has the same height and the
// arrow the same place open and closed, so a second tap undoes the first (#364). Open, its name is a
// button for what the meal adds up to, and its ⋯ shows beside the arrow.
import type { MouseEvent, ReactNode } from 'react'
import { t } from '@forklift/core/i18n'
import { macroLines } from '../lib/food-day.ts'
import { energyUnitLabel, foodsCount, macroLabel, macroNum } from '../lib/food-labels.ts'
import { isPending } from '../lib/food-outbox.ts'
import Icon from './Icon.tsx'
import type { DiaryEntry, NutrientTotals } from '@forklift/contract/food/types'

// each macro by its mark, in the colour of its bar at the top of the day
const MARKS = [
  { code: 'protein', icon: 'muscle' },
  { code: 'carbohydrate', icon: 'bread' },
  { code: 'fat', icon: 'avocado' }
] as const

interface Props {
  name: string
  entries: DiaryEntry[]
  subtotal: NutrientTotals
  /** In place of the energy: how much was drunk, with what waits in it. */
  value?: string
  /** Meals of the plan that wait here. */
  planned?: number
  open: boolean
  toggle: () => void
  info: () => void
  more?: (button: HTMLElement) => void
  children?: ReactNode
}

export default function FoodMealCard(p: Props) {
  const { name, entries, open, toggle, planned = 0 } = p
  const num = new Map(
    macroLines(p.subtotal, null).map(l => [
      l.code,
      l.value == null ? '–' : (l.atLeast ? '≥ ' : '') + macroNum(l.code, l.value)
    ])
  )
  const waiting = entries.some(e => isPending(e.id))
  const holds = [entries.length > 0 && foodsCount(entries.length), planned > 0 && t('{0} planned', planned)]
    .filter(Boolean)
    .join(' · ')
  const { more } = p
  return (
    <section className="sect food-mealcard" aria-label={name}>
      <div className="sect-b">
        <div className={'lrow food-mealcard-h' + (open ? '' : ' tap')}>
          {open ? (
            <h2 className="lrow-m">
              <button type="button" className="food-meal-n" aria-haspopup="dialog" onClick={p.info}>
                {name}
                <Icon name="info" />
              </button>
            </h2>
          ) : (
            // the button covers the whole line (food.css), the arrow included
            <button type="button" className="lrow-m food-mealcard-b" aria-expanded={false} onClick={toggle}>
              <span className="lrow-t">
                {name} <span className="food-mealcard-n">{holds}</span>
              </span>
              {entries.length > 0 ? (
                <span className="lrow-s food-mealcard-m">
                  {MARKS.map(m => (
                    <span key={m.code} className={'food-' + m.code}>
                      <Icon name={m.icon} />
                      <span className="vh">{macroLabel(m.code)} </span>
                      {t('{0} g', num.get(m.code) ?? '–')}
                    </span>
                  ))}
                </span>
              ) : (
                <span className="lrow-s">{t('Nothing logged yet')}</span>
              )}
              {waiting && (
                <span className="lrow-s">
                  {p.value
                    ? t('Waiting to be sent: only the amount is counted yet.')
                    : t('Foods waiting to be sent are not counted yet.')}
                </span>
              )}
            </button>
          )}
          {entries.length > 0 && (
            <span className="lrow-v">{p.value ?? `${num.get('energy') ?? '–'} ${energyUnitLabel()}`}</span>
          )}
          {open && more && (
            <button
              type="button"
              className="iconbtn"
              aria-label={t('More for {0}', name)}
              aria-haspopup="dialog"
              onClick={(e: MouseEvent<HTMLButtonElement>) => more(e.currentTarget)}
            >
              <Icon name="more" />
            </button>
          )}
          {open ? (
            <button
              type="button"
              className="food-mealcard-c"
              aria-label={t('Collapse {0}', name)}
              aria-expanded
              onClick={toggle}
            >
              <Icon name="chevronUp" />
            </button>
          ) : (
            <span className="food-mealcard-c" aria-hidden="true">
              <Icon name="chevronDown" />
            </span>
          )}
        </div>
        {open && p.children}
      </div>
    </section>
  )
}
