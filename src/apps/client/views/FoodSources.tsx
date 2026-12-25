// Good sources of one vitamin or mineral (nutrition's nutrients/[code] page): what your usual
// portions already bring, then plain foods rich in it, per 100 g or per 100 kcal, one of each kind.
// Tap one to log it today, in the meal the clock suggests.
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { useDiaryDay } from '../store/useFood.ts'
import { useFoodNames } from '../store/useFoodNames.ts'
import { t } from '@forklift/core/i18n'
import { amountText, nutrientLabel } from '../lib/food-labels.ts'
import { shownName } from '../lib/food-names.ts'
import { pctOf, per100kcal } from '../lib/food-numbers.ts'
import { getFood } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import { mealFor } from '../lib/food-day.ts'
import { mealClock } from '../lib/meal-clock.ts'
import { foodToLog, logSheet } from '../components/FoodLog.ts'
import { Section, Segmented } from '../components/ui.tsx'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import { todayISO } from '@forklift/core/format'
import './food.css'
import './food-numbers.css'

type Per = '100g' | '100kcal'

export default function FoodSources() {
  const { code = '' } = useParams()
  const today = todayISO()
  const [per, setPer] = useState<Per>('100g')
  const {
    data: r,
    error,
    refetch
  } = useQuery(trpc.food.analytics.sources.queryOptions({ nutrient: code, per, date: today }))
  const { names } = useFoodNames()
  const day = useDiaryDay(today) // the meals to log into
  const name = nutrientLabel(code)
  const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))

  async function open(id: string) {
    try {
      const f = await getFood(id)
      // a food you ate before opens at the portion you logged last time
      const meal = mealFor(meals, null, today, mealClock())
      logSheet(foodToLog(f, 'search'), { date: today, meal, meals })
    } catch (e) {
      useUI.getState().toast((e as Error).message)
    }
  }

  return (
    <div className="narrow food">
      <PageHeader back="/food/nutrients" from={t('Vitamins and minerals')} title={t('{0}: good sources', name)} />
      {error && !r && <LoadError error={error} retry={() => void refetch()} />}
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
                    <span className="lrow-t">{shownName(names, m.foodId, m.name)}</span>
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
                        <span className="lrow-t">{shownName(names, f.id, f.name)}</span>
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
