// A supplement of your own, typed from its label (nutrition's supplements/new). Calories and the macros
// have fields of their own, there however the label was read (#363). Each other line says what
// its amount is: the nutrient itself ("Magnesium 200 mg"), the weight of a chemical form
// ("Magnesium citrate 1000 mg"), or another ingredient (creatine, a herb). A compound weight
// becomes an elemental amount only for an exactly defined form, worked out by the server and marked
// "calculated"; the app never fills in a value the label does not give. The label can be photographed
// instead (lib/supplement-parse.ts): the lines are then filled with what was read, to compare with it.
import { useMemo, useState, type ChangeEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { stackChanged, takenCorrected } from '../lib/supplement-data.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import {
  AMOUNT_UNITS,
  CATEGORIES,
  FORMS,
  MACROS,
  SERVING_UNITS,
  blankRow,
  elementalPreview,
  emptySupplementForm,
  formFromSupplement,
  formFromSupplementLabel,
  formProblem,
  isMacroLine,
  macroOf,
  renamed,
  supplementBody,
  withMacro,
  type IngredientRow,
  type SupplementFormValues
} from '../lib/supplements.ts'
import { LABEL_NUTRIENTS, categoryLabel, formLabel, nutrientLabel, servingUnitLabel } from '../lib/supplement-labels.ts'
import { ONCE } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import { trpcClient } from '../lib/trpc.ts'
import { confirmSheet } from '../sheets.tsx'
import { LabelPhoto, useLabelPhoto } from '../components/LabelPhoto.tsx'
import { keptSupplement } from '../lib/label-scan.ts'
import Icon from '../components/Icon.tsx'
import { Button, MenuButton, NumberField, Row, Section, Switch, TextField } from '../components/ui.tsx'
import { PageHeader } from '../components/PageHeader.tsx'
import type { Compound } from '@forklift/contract/food/types'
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
          onChange={(e: ChangeEvent<HTMLInputElement>) => set(renamed(row, e.target.value))}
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
      {/* one menu for all of it: what is not a nutrient yet can be made one here */}
      <MenuButton
        title={t('Counts as')}
        value={row.amountBasis === 'nutrient' ? row.nutrientCode : `:${row.amountBasis}`}
        options={[
          { value: '', label: t('Pick a nutrient') },
          { value: ':ingredient', label: t('Another ingredient, not counted') },
          { value: ':compound', label: t('Weight of a chemical form') },
          ...LABEL_NUTRIENTS.filter(([code]) => code === row.nutrientCode || !MACROS.some(m => m.code === code)).map(
            ([code, , label]) => ({ value: code, label: label() })
          )
        ]}
        onChange={v =>
          set(
            v === ':ingredient' || v === ':compound'
              ? { amountBasis: v === ':compound' ? 'compound' : 'ingredient', nutrientCode: '' }
              : { amountBasis: 'nutrient', nutrientCode: v }
          )
        }
      />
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

// Back where it was opened from, if that is in the supplements.
const backFrom = (asked: string | null) =>
  asked && asked.startsWith('/food/supplements') ? asked : '/food/supplements'

// The lines below the macros, and what still keeps the form from saving.
const linesOf = (form: SupplementFormValues | null) =>
  form
    ? { lines: form.ingredients.filter(r => !isMacroLine(r)), problem: formProblem(form) }
    : { lines: [], problem: 'name' as const }

function ProductFields({
  form,
  set,
  focusName
}: {
  form: SupplementFormValues
  set: (p: Partial<SupplementFormValues>) => void
  focusName: boolean
}) {
  return (
    <Section>
      <FormRow label={t('Name')} htmlFor="sp-name">
        <TextField
          id="sp-name"
          className="food-form-in"
          value={form.name}
          maxLength={200}
          autoFocus={focusName}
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
          onChange={v => set({ category: v })}
        />
      </FormRow>
      <FormRow label={t('Form')}>
        <MenuButton
          title={t('Form')}
          value={form.form}
          options={FORMS.map(c => ({ value: c, label: formLabel(c) }))}
          onChange={v => set({ form: v })}
        />
      </FormRow>
    </Section>
  )
}

function ServingFields({ form, set }: { form: SupplementFormValues; set: (p: Partial<SupplementFormValues>) => void }) {
  return (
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
  )
}

function MacroFields({ form, set }: { form: SupplementFormValues; set: (p: Partial<SupplementFormValues>) => void }) {
  return (
    <Section title={t('Nutrition per serving')}>
      {MACROS.map(m => (
        <FormRow key={m.code} label={nutrientLabel(m.code)} htmlFor={'sp-' + m.code} unit={m.unit}>
          <NumberField
            id={'sp-' + m.code}
            className="food-form-n"
            value={macroOf(form.ingredients, m.code)}
            nullable
            placeholder="–"
            onChange={v => set({ ingredients: withMacro(form.ingredients, m.code, v) })}
          />
        </FormRow>
      ))}
    </Section>
  )
}

export default function SupplementEdit() {
  const nav = useNavigate()
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const isNew = !id || id === 'new'
  const asked = params.get('back')
  const back = backFrom(asked)
  const compoundsQ = useQuery(
    trpc.food.supplements.compounds.queryOptions(undefined, { staleTime: Infinity, select: r => r.items })
  )
  const productQ = useQuery(
    trpc.food.supplements.get.queryOptions({ id: id ?? '' }, { ...ONCE, enabled: !isNew, select: r => r.supplement })
  )
  const compounds = compoundsQ.data ?? []
  const error = compoundsQ.error ?? productQ.error
  const [busy, setBusy] = useState(false)
  const [correct, setCorrect] = useState(true)

  const product = productQ.data
  // the product as it was opened, until something is typed (its rows have keys of their own)
  const [empty] = useState(emptySupplementForm)
  const opened = useMemo(
    () => (isNew ? empty : product && compoundsQ.data ? formFromSupplement(product, compoundsQ.data) : null),
    [isNew, empty, product, compoundsQ.data]
  )
  const [edited, setEdited] = useState<SupplementFormValues | null>(() => {
    // what was typed before Android closed the app behind its camera, its rows with keys of this run
    const kept = isNew ? keptSupplement() : null
    return kept && { ...kept, ingredients: kept.ingredients.map(r => ({ ...r, key: blankRow().key })) }
  })
  const form = edited ?? opened
  const label = useLabelPhoto({
    of: 'supplement',
    isNew,
    // the chemical forms tell the weight of a salt from the mineral in it
    ready: !compoundsQ.isPending,
    typed: edited,
    onRead: r => {
      setEdited(f => formFromSupplementLabel(f ?? empty, r, compounds))
      return t('Read {0} lines. Compare them with the label before you save.', r.lines.length)
    }
  })

  const set = (p: Partial<SupplementFormValues>) =>
    setEdited(f => {
      const now = f ?? opened
      return now && { ...now, ...p }
    })
  const setRow = (key: string, p: Partial<IngredientRow>) =>
    setEdited(f => {
      const now = f ?? opened
      return now && { ...now, ingredients: now.ingredients.map(r => (r.key === key ? { ...r, ...p } : r)) }
    })
  const { lines, problem } = linesOf(form)

  const save = async () => {
    if (!form || problem) return
    setBusy(true)
    try {
      const body = supplementBody(form)
      const { supplement: s } = isNew
        ? await trpcClient.food.supplements.create.mutate(body)
        : await trpcClient.food.supplements.update.mutate({ ...body, id, correctTaken: correct })
      await Promise.all([stackChanged(), !isNew && correct && takenCorrected()])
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
          await trpcClient.food.supplements.remove.mutate({ id: id! })
          await stackChanged()
          toast(t('Deleted'))
          nav(back, { replace: true })
        } catch (e) {
          toast((e as Error).message)
        }
      }
    })

  return (
    <div className="narrow food">
      <PageHeader back={back} from={t('Supplements')} title={isNew ? t('New supplement') : t('Edit product')} />
      {error && <div className="card food-error">{error.message}</div>}
      {!form && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {form && (
        <>
          {isNew && (
            <LabelPhoto
              label={label}
              hint={t('Photograph the list of ingredients with their amounts, or type it in below.')}
              none={t(
                'No ingredients with amounts found in this photo. Fill the picture with that part of the label, in good light, and try again.'
              )}
            />
          )}
          <p className="muted small food-note">
            {t('Copy the values from the label. The app never fills in a missing value and never suggests a dose.')}
          </p>
          <ProductFields form={form} set={set} focusName={isNew && !label.scan} />
          <ServingFields form={form} set={set} />

          <MacroFields form={form} set={set} />

          <h2 className="sect-t">{t('Other nutrients and ingredients')}</h2>
          {lines.map(r => (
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

          {!isNew && (
            <Section footer={t('What you already took gets these values too. Off, it keeps the old ones.')}>
              <Row title={t('Correct past doses')}>
                <Switch checked={correct} onChange={setCorrect} aria-label={t('Correct past doses')} />
              </Row>
            </Section>
          )}

          {problem === 'serving' && form.name.trim() && (
            <p className="muted small food-note">{t('Enter the serving size the values are for.')}</p>
          )}
          <div style={{ height: 8 }} />
          <Button variant="primary" onClick={save} disabled={busy || label.reading || !!problem}>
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
