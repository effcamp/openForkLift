// A supplement of your own, typed from its label (nutrition's supplements/new; root docs/WAVE3.md
// step 3, area 5). Each line says what its amount is: the nutrient itself ("Magnesium 200 mg"), the
// weight of a chemical form ("Magnesium citrate 1000 mg"), or another ingredient (creatine, a
// herb). A compound weight becomes an elemental amount only for an exactly defined form, worked out
// by the server and marked "calculated"; the app never fills in a value the label does not give.
import { useEffect, useState, type ChangeEvent, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.js'
import { useSupplements } from '../store/useSupplements.ts'
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.js'
import {
  AMOUNT_UNITS,
  CATEGORIES,
  FORMS,
  SERVING_UNITS,
  blankRow,
  elementalPreview,
  emptySupplementForm,
  formFromSupplement,
  formProblem,
  supplementBody,
  type IngredientRow,
  type SupplementFormValues
} from '../lib/supplements.ts'
import { LABEL_NUTRIENTS, categoryLabel, formLabel, nutrientLabel, servingUnitLabel } from '../lib/supplement-labels.ts'
import * as api from '../lib/supplement-api.ts'
import { confirmSheet } from '../sheets.jsx'
import { Button, Icon, MenuButton, NumberField, Section, TextField } from '../components/typed.ts'
import type { Compound } from '../types/food.ts'
import './food.css'

const toast = (msg: string) => useUI.getState().toast(msg)

function FormRow({
  label,
  htmlFor,
  unit,
  children
}: {
  label: string
  htmlFor?: string
  unit?: string
  children: ReactNode
}) {
  return (
    <div className="lrow food-form-row">
      <label className="lrow-m" htmlFor={htmlFor}>
        <span className="lrow-t">{label}</span>
      </label>
      {children}
      {unit && <span className="muted small food-form-u">{unit}</span>}
    </div>
  )
}

function Line({
  row,
  compounds,
  set,
  remove
}: {
  row: IngredientRow
  compounds: Compound[]
  set: (p: Partial<IngredientRow>) => void
  remove: () => void
}) {
  const compound = compounds.find(c => c.id === row.compoundId)
  const preview = row.amountBasis === 'compound' ? elementalPreview(row.amount, row.unit, compound) : null
  return (
    <div className="card food-supp-line">
      <div className="food-portion">
        <TextField
          value={row.name}
          maxLength={160}
          placeholder={t('Ingredient')}
          aria-label={t('Ingredient')}
          onChange={(e: ChangeEvent<HTMLInputElement>) => set({ name: e.target.value })}
        />
        <button type="button" className="iconbtn" aria-label={t('Delete')} onClick={remove}>
          <Icon name="trash" />
        </button>
      </div>
      <div className="food-portion">
        <NumberField
          className="food-form-n"
          value={row.amount}
          nullable
          placeholder="–"
          aria-label={t('Amount')}
          onChange={v => set({ amount: v })}
        />
        <MenuButton
          title={t('Unit')}
          value={row.unit}
          options={AMOUNT_UNITS.map(u => ({ value: u, label: u }))}
          onChange={v => set({ unit: v })}
        />
      </div>
      <MenuButton
        title={t('What the amount is')}
        value={row.amountBasis}
        options={[
          { value: 'nutrient', label: t('The nutrient itself') },
          { value: 'compound', label: t('Weight of a chemical form') },
          { value: 'ingredient', label: t('Another ingredient') }
        ]}
        onChange={v => set({ amountBasis: v as IngredientRow['amountBasis'] })}
      />
      {row.amountBasis === 'nutrient' && (
        <MenuButton
          title={t('Nutrient')}
          value={row.nutrientCode}
          options={[
            { value: '', label: t('Pick a nutrient') },
            ...LABEL_NUTRIENTS.map(([code, unit, label]) => ({ value: code, label: `${label()} (${unit})` }))
          ]}
          onChange={v => set({ nutrientCode: v })}
        />
      )}
      {row.amountBasis === 'compound' && (
        <>
          <MenuButton
            title={t('Chemical form')}
            value={row.compoundId}
            options={[
              { value: '', label: t('Other or unknown form') },
              ...compounds.map(c => ({ value: c.id, label: `${c.name} · ${c.formula}` }))
            ]}
            onChange={v => set({ compoundId: v })}
          />
          <p className="muted small food-note">
            {preview != null && compound
              ? t(
                  'About {0} {1} of {2}, worked out from {3}',
                  fmtNum(Math.round(preview * 10) / 10),
                  row.unit,
                  nutrientLabel(compound.nutrient),
                  compound.formula
                )
              : t('Without a known form the amount of the nutrient stays unknown and does not count.')}
          </p>
        </>
      )}
    </div>
  )
}

export default function SupplementEdit() {
  const nav = useNavigate()
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const isNew = !id || id === 'new'
  const asked = params.get('back')
  const back = asked && asked.startsWith('/food/supplements') ? asked : '/food/supplements'
  const [form, setForm] = useState<SupplementFormValues | null>(isNew ? emptySupplementForm() : null)
  const [compounds, setCompounds] = useState<Compound[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    api.compounds().then(
      cs => {
        if (!live) return
        setCompounds(cs)
        if (!isNew)
          api.getSupplement(id!).then(
            s => {
              if (live) setForm(formFromSupplement(s, cs))
            },
            e => {
              if (live) setError((e as Error).message)
            }
          )
      },
      e => {
        if (live) setError((e as Error).message)
      }
    )
    return () => {
      live = false
    }
  }, [id])

  const set = (p: Partial<SupplementFormValues>) => setForm(f => (f ? { ...f, ...p } : f))
  const setRow = (key: string, p: Partial<IngredientRow>) =>
    setForm(f => (f ? { ...f, ingredients: f.ingredients.map(r => (r.key === key ? { ...r, ...p } : r)) } : f))
  const problem = form ? formProblem(form) : 'name'

  const save = async () => {
    if (!form || problem) return
    setBusy(true)
    try {
      const s = isNew
        ? await api.createSupplement(supplementBody(form))
        : await api.updateSupplement(id!, supplementBody(form))
      await useSupplements.getState().changed()
      toast(t('Saved'))
      // back to the list, with the product open to add it to the stack
      const url = new URL(back, 'http://x')
      url.searchParams.set('product', s.id)
      nav(url.pathname + url.search, { replace: true })
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const remove = () =>
    confirmSheet({
      title: t('Delete this supplement?'),
      message: t('It leaves the catalogue and your supplements. What you took keeps its label.'),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: async () => {
        try {
          await api.deleteSupplement(id!)
          await useSupplements.getState().changed()
          toast(t('Deleted'))
          nav(back, { replace: true })
        } catch (e) {
          toast((e as Error).message)
        }
      }
    })

  return (
    <div className="narrow food">
      <div className="hdr">
        <button
          type="button"
          className="iconbtn"
          data-back={back}
          onClick={() => nav(back)}
          aria-label={t('Supplements')}
        >
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{isNew ? t('New supplement') : t('Edit product')}</h1>
        </div>
      </div>
      {error && <div className="card food-error">{error}</div>}
      {!form && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {form && (
        <>
          <p className="muted small food-note">
            {t('Copy the values from the label. The app never fills in a missing value and never suggests a dose.')}
          </p>
          <Section>
            <FormRow label={t('Name')} htmlFor="sp-name">
              <TextField
                id="sp-name"
                className="food-form-in"
                value={form.name}
                maxLength={200}
                autoFocus={isNew}
                onChange={(e: ChangeEvent<HTMLInputElement>) => set({ name: e.target.value })}
              />
            </FormRow>
            <FormRow label={t('Brand')} htmlFor="sp-brand">
              <TextField
                id="sp-brand"
                className="food-form-in"
                value={form.brand}
                maxLength={120}
                placeholder={t('Optional')}
                onChange={(e: ChangeEvent<HTMLInputElement>) => set({ brand: e.target.value })}
              />
            </FormRow>
            <FormRow label={t('Category')}>
              <MenuButton
                title={t('Category')}
                value={form.category}
                options={CATEGORIES.map(c => ({ value: c, label: categoryLabel(c) }))}
                onChange={v => set({ category: v as SupplementFormValues['category'] })}
              />
            </FormRow>
            <FormRow label={t('Form')}>
              <MenuButton
                title={t('Form')}
                value={form.form}
                options={FORMS.map(c => ({ value: c, label: formLabel(c) }))}
                onChange={v => set({ form: v as SupplementFormValues['form'] })}
              />
            </FormRow>
          </Section>
          <Section title={t('Serving')}>
            <FormRow label={t('Serving size')} htmlFor="sp-sq">
              <NumberField
                id="sp-sq"
                className="food-form-n"
                value={form.servingQuantity}
                nullable
                onChange={v => set({ servingQuantity: v })}
              />
            </FormRow>
            <FormRow label={t('Unit')}>
              <MenuButton
                title={t('Unit')}
                value={form.servingUnit}
                options={[...new Set([...SERVING_UNITS, form.servingUnit])].map(u => ({
                  value: u,
                  label: servingUnitLabel(u, form.servingQuantity ?? 1)
                }))}
                onChange={v => set({ servingUnit: v })}
              />
            </FormRow>
            <FormRow label={t('Serving weight')} htmlFor="sp-sw" unit="g">
              <NumberField
                id="sp-sw"
                className="food-form-n"
                value={form.servingWeightG}
                nullable
                placeholder={t('Optional')}
                onChange={v => set({ servingWeightG: v })}
              />
            </FormRow>
            <FormRow label={t('Barcode')} htmlFor="sp-bc">
              <TextField
                id="sp-bc"
                className="food-form-in"
                inputMode="numeric"
                value={form.barcode}
                maxLength={20}
                placeholder={t('Optional')}
                onChange={(e: ChangeEvent<HTMLInputElement>) => set({ barcode: e.target.value.replace(/\D/g, '') })}
              />
            </FormRow>
          </Section>

          <h2 className="sect-t">{t('Per serving')}</h2>
          {form.ingredients.map(r => (
            <Line
              key={r.key}
              row={r}
              compounds={compounds}
              set={p => setRow(r.key, p)}
              remove={() => set({ ingredients: form.ingredients.filter(x => x.key !== r.key) })}
            />
          ))}
          <Button
            size="sm"
            variant="ghost"
            icon="plusCircle"
            onClick={() => set({ ingredients: [...form.ingredients, blankRow()] })}
          >
            {t('Add an ingredient')}
          </Button>
          <p className="muted small food-note">{t('Label information, not advice.')}</p>

          {problem === 'serving' && form.name.trim() && (
            <p className="muted small food-note">{t('Enter the serving size the values are for.')}</p>
          )}
          <div style={{ height: 8 }} />
          <Button variant="primary" onClick={save} disabled={busy || !!problem}>
            {t('Save')}
          </Button>
          {!isNew && (
            <>
              <div style={{ height: 10 }} />
              <Button variant="ghost" icon="trash" onClick={remove} disabled={busy}>
                {t('Delete')}
              </Button>
            </>
          )}
        </>
      )}
    </div>
  )
}
