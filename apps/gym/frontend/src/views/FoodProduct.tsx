// Adding a missing product from its label (nutrition's contribute page, root docs/WAVE3.md step 3
// area 3): what the pack says, per 100 g or ml or per serving, with what it leaves out left
// unknown. The server keeps it in the catalogue straight away (one owner, no review queue), so
// the next scan of its barcode finds it. Saved, it opens the amount sheet to log it.
import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useFood, dayState } from '../store/useFood.ts'
import { t } from '../lib/i18n.js'
import { todayISO } from '../lib/format.js'
import { dayFrom, mealFor } from '../lib/food-day.ts'
import { LABEL_FIELDS, canonicalBarcode, digitsOnly, labelProblem, productFromLabel, type LabelField, type LabelForm, type LabelProblem } from '../lib/food-barcode.ts'
import { barcodePath } from '../lib/food-scan.ts'
import { addProduct } from '../lib/food-api.ts'
import { ProductCard, logProduct } from '../components/FoodProductCard.tsx'
import { Button, Icon, NumberField, Section, Segmented } from '../components/typed.ts'
import type { Food } from '../types/food.ts'
import './food.css'
import './food-barcode.css'

const FIELD_LABEL: Record<LabelField, () => string> = {
  energy: () => t('Energy'),
  fat: () => t('Fat'),
  saturated_fat: () => t('Saturated fat'),
  carbohydrate: () => t('Carbs'),
  sugars: () => t('Sugars'),
  fibre: () => t('Fibre'),
  protein: () => t('Protein'),
  salt: () => t('Salt'),
}

const PROBLEM: Record<LabelProblem, () => string> = {
  name: () => t('Give the product a name.'),
  energy: () => t('Type the energy from the label.'),
  serving: () => t('Type how big one serving is.'),
  barcode: () => t('That is not a valid barcode. Check the digits and try again.'),
}

function Line({ label, unit, children }: { label: string; unit?: string; children: ReactNode }) {
  return <label className="lrow food-t-row"><span className="lrow-m"><span className="lrow-t">{label}</span></span>
    {children}{unit !== undefined && <span className="food-t-u">{unit}</span>}</label>
}

export default function FoodProduct() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const today = todayISO()
  const date = dayFrom(params.get('date'), today)
  const mealParam = params.get('meal')
  const { day } = useFood(dayState(date))
  const food = useFood()
  const [f, setF] = useState<LabelForm>({
    name: '', brand: '', barcode: digitsOnly(params.get('barcode') ?? ''), basisUnit: 'g', per: '100',
    values: {}, servingLabel: '', servingSize: null, packageSize: null,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ message: string; taken?: string } | null>(null)
  const [tried, setTried] = useState(false)
  const [created, setCreated] = useState<Food | null>(null)
  const set = (p: Partial<LabelForm>) => setF(x => ({ ...x, ...p }))
  const setValue = (k: LabelField, v: number | null) => setF(x => ({ ...x, values: { ...x.values, [k]: v } }))
  const dayPath = date === today ? '/food' : `/food?date=${date}`
  const backTo = f.barcode ? barcodePath(f.barcode, { date: params.get('date'), meal: mealParam }) : '/food/add?date=' + date

  useEffect(() => { if (!day) food.load(date) }, [date])   // the meals to log into

  const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
  const log = (p: Food) => logProduct(p, { date, meal: mealFor(meals, mealParam, new Date().getHours()), meals, done: () => nav(dayPath, { replace: true }) })
  const problem = labelProblem(f)

  const save = async () => {
    setTried(true)
    if (problem) return
    setBusy(true)
    setError(null)
    try {
      const p = await addProduct(productFromLabel(f, t('serving')))
      setCreated(p)
      log(p)
    } catch (e) {
      const err = e as Error & { code?: string }
      if (err.code === 'barcode_exists') setError({ message: t('A product with this barcode is already there.'), taken: canonicalBarcode(digitsOnly(f.barcode)) ?? undefined })
      else setError({ message: err.message })
    } finally { setBusy(false) }
  }

  const header = <div className="hdr">
    <button type="button" className="iconbtn" data-back={backTo} onClick={() => nav(backTo)} aria-label={t('Back')}><Icon name="chevronLeft" /></button>
    <div style={{ flex: 1, marginInlineStart: 12 }}><h1>{t('Add a product')}</h1></div>
  </div>

  if (created) return <div className="narrow food">
    {header}
    <p className="muted small food-note">{t('Saved. Scan its barcode next time and it is there.')}</p>
    <ProductCard food={created} onLog={() => log(created)} />
  </div>

  const basis = f.basisUnit
  const perLabel = f.per === 'serving' ? t('Per serving') : t('Per 100 {0}', basis)
  return <div className="narrow food">
    {header}
    <p className="muted small food-note">{t('Type what the label says. Leave a value empty when the label does not give it.')}</p>

    <Section>
      <Line label={t('Name')}><input className="input food-p-in" value={f.name} onChange={e => set({ name: e.target.value })} aria-label={t('Name')} autoFocus /></Line>
      <Line label={t('Brand')}><input className="input food-p-in" value={f.brand} onChange={e => set({ brand: e.target.value })} placeholder={t('Optional')} aria-label={t('Brand')} /></Line>
      <Line label={t('Barcode')}><input className="input food-p-in" inputMode="numeric" value={f.barcode} onChange={e => set({ barcode: digitsOnly(e.target.value) })} placeholder={t('Optional')} aria-label={t('Barcode')} /></Line>
    </Section>

    <Section title={t('The label')} footer={t('Salt is kept as sodium. Values per serving are worked out per 100.')}>
      <div className="lrow food-seg">
        <Segmented value={f.per} onChange={per => set({ per })} options={[{ value: '100' as const, label: t('Per 100 {0}', basis) }, { value: 'serving' as const, label: t('Per serving') }]} />
      </div>
      <div className="lrow food-seg">
        <Segmented value={basis} onChange={basisUnit => set({ basisUnit })} options={[{ value: 'g' as const, label: t('Solid (g)') }, { value: 'ml' as const, label: t('Liquid (ml)') }]} />
      </div>
      {f.per === 'serving' && <Line label={t('Serving size')} unit={basis}>
        <NumberField className="food-t-in" value={f.servingSize} nullable onChange={v => set({ servingSize: v })} aria-label={`${t('Serving size')} (${basis})`} /></Line>}
      {LABEL_FIELDS.map(k => <Line key={k} label={FIELD_LABEL[k]()} unit={k === 'energy' ? 'kcal' : 'g'}>
        <NumberField className="food-t-in" value={f.values[k] ?? null} nullable onChange={v => setValue(k, v)} placeholder="–"
          aria-label={`${FIELD_LABEL[k]()} (${k === 'energy' ? 'kcal' : 'g'}), ${perLabel}`} /></Line>)}
    </Section>

    <Section title={t('Portions')} footer={t('Optional. A serving and the package show up as amounts when you log it.')}>
      <Line label={t('Serving name')}><input className="input food-p-in" value={f.servingLabel} onChange={e => set({ servingLabel: e.target.value })} placeholder={t('serving')} aria-label={t('Serving name')} /></Line>
      {f.per === '100' && <Line label={t('Serving size')} unit={basis}>
        <NumberField className="food-t-in" value={f.servingSize} nullable onChange={v => set({ servingSize: v })} placeholder="–" aria-label={`${t('Serving size')} (${basis})`} /></Line>}
      <Line label={t('Package size')} unit={basis}>
        <NumberField className="food-t-in" value={f.packageSize} nullable onChange={v => set({ packageSize: v })} placeholder="–" aria-label={`${t('Package size')} (${basis})`} /></Line>
    </Section>

    {tried && problem && <div className="muted small food-note" role="alert">{PROBLEM[problem]()}</div>}
    {error && <div className="food-note" role="alert">
      <div className="muted small">{error.message}</div>
      {error.taken && <Button size="sm" variant="tinted" onClick={() => nav(barcodePath(error.taken!, { date: params.get('date'), meal: mealParam }), { replace: true })}>{t('Show it')}</Button>}
    </div>}
    <Button variant="primary" className="food-save" disabled={busy} onClick={save}>{t('Save and log')}</Button>
  </div>
}
