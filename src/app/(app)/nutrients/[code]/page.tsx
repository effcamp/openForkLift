'use client'
// Where to get more of one vitamin or mineral: what your usual portions already bring, then plain
// foods that are rich in it, per 100 g or per 100 kcal. Tap one to log it.
import { useParams } from 'next/navigation'
import { useState } from 'react'
import { defaultMeal } from '@/components/AddSheet'
import { useApp } from '@/components/AppProvider'
import { FoodSheet, sheetFoodFromFood, type SheetFood } from '@/components/FoodSheet'
import { ErrorBox, Header, Section, Segmented, Skeleton, errorText, toast } from '@/components/ui'
import { api, useApi } from '@/lib/client/api'
import { localISO } from '@/lib/client/format'
import { foodName } from '@/lib/client/foodName'
import type { Food } from '@/lib/client/types'
import type { MessageKey } from '@/i18n'

interface Sources {
  unit: string
  reference: number
  mine: { name: string; foodId: string | null; perPortion: number; times: number }[]
  catalogue: { id: string; name: string; names: Partial<Record<string, string>>; source: string; basisUnit: string; amount: number; energy: number }[]
}

export default function NutrientSourcesPage() {
  const { t, fmt, user } = useApp()
  const { code } = useParams<{ code: string }>()
  const [per, setPer] = useState<'100g' | '100kcal'>('100g')
  const r = useApi<Sources>(`/api/v1/analytics/sources?nutrient=${encodeURIComponent(code)}&per=${per}&date=${localISO()}`)
  const [food, setFood] = useState<SheetFood | null>(null)
  const name = t(`nutrient.${code}` as MessageKey)
  const amount = (v: number) => `${fmt.num(v, v < 10 ? 1 : 0)} ${r.data?.unit ?? ''}`
  const pct = (v: number) => (r.data ? Math.round((v / r.data.reference) * 100) : 0)

  async function open(id: string) {
    try {
      const f = await api<{ food: Food }>(`/api/v1/foods/${id}`)
      setFood(sheetFoodFromFood(f.food))
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }

  return (
    <>
      <Header title={t('nutr.sourcesTitle', { name })} back={{ label: t('nutr.title'), to: '/nutrients' }} />
      {r.error && <ErrorBox error={r.error} onRetry={r.reload} t={t} />}
      {!r.data && !r.error && <><Skeleton h={80} /><Skeleton h={240} /></>}
      {r.data && (
        <>
          <p className="small muted px-1 mb-3">{t('nutr.sourcesIntro', { ref: amount(r.data.reference) })}</p>
          {r.data.mine.length > 0 && (
            <Section title={t('nutr.mine')}>
              {r.data.mine.map((m) => (
                <button key={m.foodId ?? m.name} className="lrow tap w-full text-left" disabled={!m.foodId} onClick={() => m.foodId && void open(m.foodId)}>
                  <span className="lrow-m">
                    <span className="lrow-t">{m.name}</span>
                    <span className="lrow-s">{t('nutr.perPortion', { n: m.times })}</span>
                  </span>
                  <span className="lrow-v num">
                    {amount(m.perPortion)}
                    <span className="block small dim">{pct(m.perPortion)} %</span>
                  </span>
                </button>
              ))}
            </Section>
          )}
          {r.data.catalogue.length > 0 && (<>
          <div className="seg-range mb-2">
            <Segmented value={per} onChange={setPer} options={[{ value: '100g', label: t('nutr.per100g') }, { value: '100kcal', label: t('nutr.per100kcal') }]} />
          </div>
          <Section title={t('nutr.richIn', { name })} footer={per === '100kcal' ? t('nutr.per100kcalFoot') : t('nutr.per100gFoot')}>
            {r.data.catalogue.map((f) => {
              const v = per === '100kcal' && f.energy ? (f.amount / f.energy) * 100 : f.amount
              return (
                <button key={f.id} className="lrow tap w-full text-left" onClick={() => void open(f.id)}>
                  <span className="lrow-m">
                    <span className="lrow-t">{foodName(f, user.locale)}</span>
                    <span className="lrow-s">{per === '100kcal' ? t('nutr.per100kcal') : f.basisUnit === 'ml' ? t('nutr.per100ml') : t('nutr.per100g')}</span>
                  </span>
                  <span className="lrow-v num">
                    {amount(v)}
                    <span className="block small dim">{pct(v)} %</span>
                  </span>
                </button>
              )
            })}
          </Section>
          </>)}
        </>
      )}
      <FoodSheet open={!!food} onClose={() => setFood(null)} food={food} date={localISO()} meal={defaultMeal(user.settings.mealSlots)} sourceKind="search" />
    </>
  )
}
