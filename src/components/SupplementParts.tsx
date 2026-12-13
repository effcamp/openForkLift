'use client'
import { unitWord } from '@/components/units'
// Supplement label rendering that keeps compound weight and elemental amount apart.
import type { MessageKey } from '@/i18n'
import type { Supplement, SupplementIngredient } from '@/lib/client/types'
import { isNutrientCode } from '@/lib/nutrients/registry'
import { useApp } from './AppProvider'

export function IngredientLine({ i }: { i: SupplementIngredient }) {
  const { t, fmt } = useApp()
  const amount = i.amount !== null && i.unit ? `${fmt.num(i.amount)} ${i.unit}` : null
  const code = i.nutrientCode && isNutrientCode(i.nutrientCode) ? i.nutrientCode : null
  let note: React.ReactNode = null
  if (i.amountBasis === 'nutrient' && code && i.elementalAmount !== null) {
    note = <span className={i.elementalSource === 'calculated' ? 'est' : 'muted'}>{i.elementalSource === 'calculated' ? t('food.calculated') : t('supp.declared')}</span>
  } else if (i.amountBasis === 'compound') {
    note =
      code && i.elementalAmount !== null ? (
        <span className="est">
          ≈ {fmt.nutrient(code, i.elementalAmount)} {t(`nutrient.${code}` as MessageKey)} {t('supp.elemental')} · {i.elementalSource === 'declared' ? t('supp.declared') : t('food.calculated')}
        </span>
      ) : (
        <span className="miss">{t('supp.compound')} · {t('supp.noElemental')}</span>
      )
  } else if (!code || i.elementalAmount === null) {
    note = <span className="dim">{t('supp.notCounted')}</span>
  }
  return (
    <div className="flex justify-between gap-3 py-2 hair text-[0.9375rem]">
      <div className="min-w-0">
        <div>{i.name}</div>
        {i.form && <div className="small muted truncate">{i.form}</div>}
        {note && <div className="small">{note}</div>}
      </div>
      <div className="num text-end whitespace-nowrap">{amount ?? <span className="dim">-</span>}</div>
    </div>
  )
}

export function SupplementLabel({ s }: { s: Supplement }) {
  const { t } = useApp()
  return (
    <div>
      <div className="small muted mb-1">
        {t('supp.ingredients')}: {s.servingQuantity} {unitWord(s.servingUnit, t)}
        {s.servingWeightG && s.servingUnit !== 'g' ? ` (${s.servingWeightG} g)` : ''}
      </div>
      {s.ingredients.map((i, n) => <IngredientLine key={n} i={i} />)}
      <p className="small dim mt-2">
        {t('food.attribution')}: {s.attribution} · {t('common.licence')}: {s.license}
        {s.sourceUrl && <> · <a href={s.sourceUrl} target="_blank" rel="noreferrer noopener">{t('common.source')}</a></>}
      </p>
      <p className="small dim mt-1">{t('supp.noMedical')}</p>
    </div>
  )
}
