// Good sources of one vitamin or mineral (nutrition's nutrients/[code] page; root docs/WAVE3.md
// step 3, area 7): what your usual portions already bring, then plain foods rich in it, per 100 g
// or per 100 kcal, one of each kind. Tap one to log it today, in the meal of the hour.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { useDiaryDay } from '../store/useFood.ts'
import { t } from '@forklift/core/i18n'
import { amountText, nutrientLabel } from '../lib/food-labels.ts'
import { pctOf, per100kcal } from '../lib/food-numbers.ts'
import { trpc } from '../lib/query.ts'
import { trpcClient } from '../lib/trpc.ts'
import { basisOf, defaultAmount } from '../lib/food-amount.ts'
import { logSheet } from '../components/FoodLog.ts'
import Icon from '../components/Icon.tsx'
import { Button, Section, Segmented } from '../components/ui.tsx'
import { foodToday } from '@forklift/core/food-prefs'
import './food.css'
import './food-numbers.css'

type Per = '100g' | '100kcal'

export default function FoodSources() {
  const nav = useNavigate()
  const { code = '' } = useParams()
  const today = foodToday()
  const [per, setPer] = useState<Per>('100g')
  const {
    data: r,
    error,
    refetch
  } = useQuery(trpc.food.analytics.sources.queryOptions({ nutrient: code, per, date: today }))
  const day = useDiaryDay(today) // the meals to log into
  const name = nutrientLabel(code)
  const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))

  async function open(id: string) {
    try {
      const { food: f } = await trpcClient.food.foods.get.query({ id })
      const b = basisOf(f)
      // a food you ate before opens at the portion you logged last time
      const start = f.last ? { amount: f.last.amount, unit: f.last.unit } : defaultAmount(b)
      logSheet(
        { name: f.name, brand: f.brand, basis: b, start, ref: { foodId: f.id }, sourceKind: 'search' },
        { date: today, meal: null, meals, done: () => {} }
      )
    } catch (e) {
      useUI.getState().toast((e as Error).message)
    }
  }

  return (
    <div className="narrow food">
      <div className="hdr">
        <button
          type="button"
          className="iconbtn"
          data-back="/food/nutrients"
          onClick={() => nav('/food/nutrients')}
          aria-label={t('Vitamins and minerals')}
        >
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{t('{0}: good sources', name)}</h1>
        </div>
      </div>
      {error && !r && (
        <div className="card food-error">
          <div>{error.message}</div>
          <div style={{ height: 10 }} />
          <Button size="sm" icon="reset" onClick={() => void refetch()}>
            {t('Try again')}
          </Button>
        </div>
      )}
      {!r && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {r && (
        <>
          <p className="muted small fnum-intro">
            {t('Your reference is {0} a day. The percentages are of that.', amountText(r.reference, r.unit))}
          </p>
          {r.mine.length > 0 && (
            <Section title={t('Already on your plate')}>
              {r.mine.map(m => (
                <button
                  key={m.foodId ?? m.name}
                  type="button"
                  className="lrow tap food-entry fnum-row"
                  disabled={!m.foodId}
                  onClick={() => m.foodId && void open(m.foodId)}
                >
                  <span className="lrow-m">
                    <span className="lrow-t">{m.name}</span>
                    <span className="lrow-s">{t('Your usual portion, logged {0}×', m.times)}</span>
                  </span>
                  <span className="lrow-v fnum-v">
                    {amountText(m.perPortion, r.unit)}
                    <span className="muted small">{pctOf(m.perPortion, r.reference)} %</span>
                  </span>
                </button>
              ))}
            </Section>
          )}
          {r.catalogue.length > 0 && (
            <>
              <Segmented
                className="fnum-seg"
                value={per}
                onChange={setPer}
                options={[
                  { value: '100g' as Per, label: t('Per 100 g') },
                  { value: '100kcal' as Per, label: t('Per 100 kcal') }
                ]}
              />
              <Section
                title={t('Rich in {0}', name)}
                footer={
                  per === '100kcal'
                    ? t('The most for the fewest calories: handy when you are eating less.')
                    : t('Plain foods only: no powders, fortified cereal or a spoonful of spice.')
                }
              >
                {r.catalogue.map(f => {
                  const v = per === '100kcal' ? per100kcal(f.amount, f.energy) : f.amount
                  return (
                    <button
                      key={f.id}
                      type="button"
                      className="lrow tap food-entry fnum-row"
                      onClick={() => void open(f.id)}
                    >
                      <span className="lrow-m">
                        <span className="lrow-t">{f.name}</span>
                        <span className="lrow-s">
                          {per === '100kcal'
                            ? t('Per 100 kcal')
                            : f.basisUnit === 'ml'
                              ? t('Per 100 ml')
                              : t('Per 100 g')}
                        </span>
                      </span>
                      <span className="lrow-v fnum-v">
                        {amountText(v, r.unit)}
                        <span className="muted small">{pctOf(v, r.reference)} %</span>
                      </span>
                    </button>
                  )
                })}
              </Section>
            </>
          )}
          {!r.mine.length && !r.catalogue.length && <p className="muted small fnum-intro">{t('No foods found')}</p>}
        </>
      )}
    </div>
  )
}
