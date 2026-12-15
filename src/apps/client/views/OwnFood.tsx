// A food of your own: a product the catalogue does not have, typed from its label (nutrition's
// contribute page, without the review queue: one owner, so it is in search at once). Open one
// you added to change or delete it, and to see whether the catalogue has the same food already
// (duplicates): keep only that one and yours leaves search and your list, nothing is deleted.
// The label can be photographed instead (lib/label-scan.ts): the form is then filled with what was
// read, the photo beside it to compare, and the lines to look at twice marked.
// A barcode nobody knew opens it as /food/foods/new?barcode=…: saved, it goes back to the
// barcode's screen (FoodBarcode.tsx), which finds it now and logs it.
import { useEffect, useState, type ChangeEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import {
  LABEL_FIELDS,
  bodyFromForm,
  emptyForm,
  formFromFood,
  formFromLabel,
  formProblem,
  type LabelKey,
  type OwnFoodForm
} from '../lib/own-food.ts'
import { ONCE, createFood, deleteFood, markDuplicate, updateFood } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import { energyText, energyUnitLabel, macroLabel, nutrientLabel } from '../lib/food-labels.ts'
import { canonicalBarcode, digitsOnly } from '../lib/food-barcode.ts'
import { barcodePath } from '../lib/food-scan.ts'
import { askPhoto, forgetScan, keptScan, readLabelPhoto } from '../lib/label-scan.ts'
import type { LabelReading } from '../lib/label-parse.ts'
import { confirmSheet } from '../sheets.tsx'
import Icon from '../components/Icon.tsx'
import { Button, NumberField, Section, Segmented, TextField } from '../components/ui.tsx'
import type { Food } from '@forklift/contract/food/types'
import { energyIn, foodToday, KJ_PER_KCAL } from '@forklift/core/food-prefs'
import { dayFrom, mealFor } from '../lib/food-day.ts'
import { logProduct } from '../components/FoodProductCard.tsx'
import { useDiaryDay, useFoodPrefs } from '../store/useFood.ts'
import './food.css'

const toast = (msg: string, opts?: { action?: string; onAction?: () => void }) => useUI.getState().toast(msg, opts)

function fieldLabel(key: LabelKey): string {
  if (key === 'energy') return t('Energy')
  if (key === 'saturated_fat') return t('of which saturated')
  if (key === 'sugars') return t('of which sugars')
  if (key === 'trans_fat') return t('of which trans')
  if (key === 'cholesterol') return t('Cholesterol')
  if (key === 'protein' || key === 'carbohydrate' || key === 'fat') return macroLabel(key)
  return nutrientLabel(key)
}

function FormRow({
  label,
  htmlFor,
  unit,
  check,
  children
}: {
  label: string
  htmlFor: string
  unit?: string
  /** read off a photo, and doubtful */
  check?: boolean
  children: ReactNode
}) {
  return (
    <div className="lrow food-form-row">
      <label className="lrow-m" htmlFor={htmlFor}>
        <span className="lrow-t">{label}</span>
        {check && <span className="lrow-s food-form-check">{t('Check this one')}</span>}
      </label>
      {children}
      {unit && <span className="muted small food-form-u">{unit}</span>}
    </div>
  )
}

/** The catalogue's foods that look like this one, and the way to keep only one of them. */
function Duplicates({ food, onHidden }: { food: Food; onHidden: () => void }) {
  const { data: list } = useQuery(
    trpc.food.foods.duplicates.queryOptions({ id: food.id }, { select: r => r.candidates })
  )
  const [shown, setShown] = useState(false)
  if (food.duplicateOf && !shown) {
    const show = async () => {
      try {
        await markDuplicate(food.id, null)
        setShown(true)
        toast(t('Back in search and your list'))
      } catch (e) {
        toast((e as Error).message)
      }
    }
    return (
      <Section footer={t('It is hidden from search and your list, as a copy of another food.')}>
        <div className="lrow">
          <span className="lrow-m">
            <span className="lrow-t">{t('Hidden as a copy')}</span>
          </span>
          <Button size="xs" variant="tinted" onClick={show}>
            {t('Show it again')}
          </Button>
        </div>
      </Section>
    )
  }
  if (!list?.length) return null
  const keep = async (other: Food) => {
    try {
      await markDuplicate(food.id, other.id)
      toast(t('Yours is hidden. {0} stays.', other.name), {
        action: t('Undo'),
        onAction: () => {
          markDuplicate(food.id, null).catch(e => toast((e as Error).message))
        }
      })
      onHidden()
    } catch (e) {
      toast((e as Error).message)
    }
  }
  return (
    <Section
      title={t('Looks like the same food')}
      footer={t(
        'Keep only the other one and yours leaves search and your list. Days you logged it on stay as they are.'
      )}
    >
      {list.map(f => (
        <div key={f.id} className="lrow">
          <span className="lrow-m">
            <span className="lrow-t">{f.name}</span>
            <span className="lrow-s">
              {[
                f.brand,
                typeof f.nutrients.energy === 'number' ? `${energyText(f.nutrients.energy)} / 100 ${f.basisUnit}` : null
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
          <Button size="xs" variant="tinted" onClick={() => keep(f)}>
            {t('Keep that one')}
          </Button>
        </div>
      ))}
    </Section>
  )
}

type Scan =
  | { photo: File; state: 'reading' | 'none' | 'failed' }
  | { photo: File; state: 'read'; lines: number; columns: boolean; check: LabelReading['check'] }

/** The photographed label and what came of it. */
function ScannedLabel({ scan }: { scan: Scan }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const u = URL.createObjectURL(scan.photo)
    // oxlint-disable-next-line react/set-state-in-effect -- the address lives as long as the photo is shown
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [scan.photo])
  const text = () => {
    if (scan.state === 'reading') return t('Reading the label…')
    if (scan.state === 'none')
      return t('No nutrition table found in this photo. Fill the picture with the table, in good light, and try again.')
    if (scan.state !== 'read') return t('The label could not be read on this device. Type it in below.')
    return [
      t('Read {0} lines. Compare them with the label before you save.', scan.lines),
      scan.columns ? t('This label has two columns: these are the numbers of the first.') : null
    ]
      .filter(Boolean)
      .join(' ')
  }
  return (
    <div className="food-scan">
      {url && <img src={url} alt={t('The photographed label')} />}
      <output className="muted small food-note">{text()}</output>
    </div>
  )
}

export default function OwnFood() {
  const nav = useNavigate()
  const here = useLocation()
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const isNew = !id || id === 'new'
  // from a barcode nobody knew: the way back, and where the saved food is logged, is its screen
  const scanned = isNew ? digitsOnly(params.get('barcode') ?? '') : ''
  const scanCtx = { date: params.get('date'), meal: params.get('meal') }
  // from Track's "Scan a nutrition label": the food was photographed to be eaten, so saved, it is logged
  const toLog = isNew && params.get('log') === '1'
  const today = foodToday()
  const date = dayFrom(params.get('date'), today)
  const dayPath = date === today ? '/food' : `/food?date=${date}`
  const day = useDiaryDay(date)
  const back = scanned
    ? barcodePath(scanned, scanCtx)
    : toLog
      ? dayPath
      : '/food/library' + (params.toString() ? '?' + params.toString() : '')
  const { data: food, error } = useQuery(
    trpc.food.foods.get.queryOptions({ id: id ?? '' }, { ...ONCE, enabled: !isNew, select: r => r.food })
  )
  // the food as it was opened, until something is typed
  const opened = isNew ? { ...emptyForm(), barcode: scanned || null } : food ? formFromFood(food) : null
  const [edited, setEdited] = useState<OwnFoodForm | null>(() => (isNew ? keptScan().form : null))
  const form = edited ?? opened
  const [busy, setBusy] = useState(false)
  const [scan, setScan] = useState<Scan | null>(() => {
    const photo = isNew ? keptScan().photo : null
    return photo && { photo, state: 'reading' }
  })
  useEffect(forgetScan, [])
  const reading = scan?.state === 'reading' ? scan.photo : null
  useEffect(() => {
    if (!reading) return undefined
    const stop = new AbortController()
    const read = async () => {
      try {
        const r = await readLabelPhoto(reading, stop.signal)
        if (stop.signal.aborted) return
        if (!r) {
          setScan({ photo: reading, state: 'none' })
          return
        }
        setEdited(f => formFromLabel(f ?? { ...emptyForm(), barcode: scanned || null }, r))
        setScan({
          photo: reading,
          state: 'read',
          lines: Object.keys(r.values).length,
          columns: r.columns,
          check: r.check
        })
      } catch {
        if (!stop.signal.aborted) setScan({ photo: reading, state: 'failed' })
      }
    }
    void read()
    return () => stop.abort()
  }, [reading, scanned])
  const photograph = async (from: 'camera' | 'files') => {
    const photo = await askPhoto(from, here.pathname + here.search, edited)
    if (photo) setScan({ photo, state: 'reading' })
  }
  const doubtful = (k: LabelReading['check'][number]) => scan?.state === 'read' && scan.check.includes(k)
  /** A line the person has typed in is no longer in doubt. */
  const settle = (k: LabelReading['check'][number]) =>
    setScan(s => (s?.state === 'read' ? { ...s, check: s.check.filter(x => x !== k) } : s))

  const set = (p: Partial<OwnFoodForm>) =>
    setEdited(f => {
      const now = f ?? opened
      return now && { ...now, ...p }
    })
  const setValue = (key: LabelKey, v: number | null) => {
    settle(key)
    setEdited(f => {
      const now = f ?? opened
      return now && { ...now, values: { ...now.values, [key]: v } }
    })
  }
  const code = digitsOnly(form?.barcode ?? '')
  const badCode = !!code && !canonicalBarcode(code)
  const problem = form ? (formProblem(form) ?? (badCode ? 'barcode' : null)) : 'name'

  const save = async () => {
    if (!form || problem) return
    setBusy(true)
    try {
      const body = { ...bodyFromForm(form, t('serving')), barcode: code || null }
      const saved = isNew ? await createFood(body) : await updateFood(id!, body)
      toast(isNew ? t('Added to your foods') : t('Saved'))
      nav(scanned && saved.barcode ? barcodePath(saved.barcode, scanCtx) : back, { replace: true })
      if (toLog) {
        const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
        logProduct(saved, {
          date,
          meal: mealFor(meals, params.get('meal'), new Date().getHours()),
          meals,
          done: () => {}
        })
      }
    } catch (e) {
      const err = e as Error & { code?: string }
      const known = err.code === 'barcode_exists' ? canonicalBarcode(code) : null
      if (known)
        toast(t('A product with this barcode is already there.'), {
          action: t('Show it'),
          onAction: () => nav(barcodePath(known, scanCtx), { replace: true })
        })
      else toast(err.message)
    } finally {
      setBusy(false)
    }
  }
  const remove = () =>
    confirmSheet({
      title: t('Delete this food?'),
      message: t('It leaves your foods and search. Days you logged it on keep their numbers.'),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: async () => {
        try {
          await deleteFood(id!)
          toast(t('Deleted'))
          nav(back, { replace: true })
        } catch (e) {
          toast((e as Error).message)
        }
      }
    })

  const unit = form?.basisUnit ?? 'g'
  const eu = useFoodPrefs().energyUnit
  const shownEnergy = (kcal: number | null | undefined) =>
    kcal == null ? null : eu === 'kj' ? Math.round(energyIn(kcal, eu) * 10) / 10 : kcal
  return (
    <div className="narrow food">
      <div className="hdr">
        <button
          type="button"
          className="iconbtn"
          data-back={back}
          onClick={() => nav(back)}
          aria-label={t('Your foods')}
        >
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{isNew ? t('New food') : t('Edit food')}</h1>
        </div>
      </div>
      {error && <div className="card food-error">{error.message}</div>}
      {!form && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {form && (
        <>
          {isNew && (
            <>
              {scan ? (
                <ScannedLabel scan={scan} />
              ) : (
                <p className="muted small food-note">
                  {t('Photograph the nutrition table, or type it as the label prints it.')}
                </p>
              )}
              <div className="food-scan-acts">
                <Button
                  variant={scan ? 'tinted' : 'primary'}
                  icon="camera"
                  disabled={!!reading}
                  onClick={() => void photograph('camera')}
                >
                  {scan ? t('Photograph again') : t('Scan the label')}
                </Button>
                <Button variant="tinted" icon="image" disabled={!!reading} onClick={() => void photograph('files')}>
                  {t('Choose a photo')}
                </Button>
              </div>
            </>
          )}
          <Section>
            <FormRow label={t('Name')} htmlFor="of-name">
              <TextField
                id="of-name"
                className="food-form-in"
                value={form.name}
                maxLength={200}
                onChange={(e: ChangeEvent<HTMLInputElement>) => set({ name: e.target.value })}
              />
            </FormRow>
            <FormRow label={t('Brand')} htmlFor="of-brand">
              <TextField
                id="of-brand"
                className="food-form-in"
                value={form.brand}
                maxLength={120}
                placeholder={t('Optional')}
                onChange={(e: ChangeEvent<HTMLInputElement>) => set({ brand: e.target.value })}
              />
            </FormRow>
            <FormRow label={t('Barcode')} htmlFor="of-bc">
              <TextField
                id="of-bc"
                className="food-form-in"
                value={form.barcode ?? ''}
                inputMode="numeric"
                maxLength={20}
                placeholder={t('Optional')}
                onChange={(e: ChangeEvent<HTMLInputElement>) => set({ barcode: digitsOnly(e.target.value) || null })}
              />
            </FormRow>
            <FormRow label={t('Category')} htmlFor="of-cat">
              <TextField
                id="of-cat"
                className="food-form-in"
                value={form.category}
                maxLength={120}
                placeholder={t('Optional')}
                onChange={(e: ChangeEvent<HTMLInputElement>) => set({ category: e.target.value })}
              />
            </FormRow>
          </Section>

          <h2 className="sect-t">{t('Nutrition')}</h2>
          <div className="food-form-seg">
            <Segmented<'g' | 'ml'>
              value={form.basisUnit}
              onChange={v => set({ basisUnit: v })}
              options={[
                { value: 'g', label: t('Solid (g)') },
                { value: 'ml', label: t('Liquid (ml)') }
              ]}
            />
            <Segmented<'100' | 'serving'>
              value={form.per}
              onChange={v => set({ per: v })}
              options={[
                { value: '100', label: t('Per 100 {0}', unit) },
                { value: 'serving', label: t('Per serving') }
              ]}
            />
          </div>
          {/* not while the photo is read: what it says replaces these */}
          <fieldset className="food-form-set" disabled={!!reading}>
            <Section
              footer={
                form.per === 'serving' ? t('Saved per 100 {0}, worked out from the serving size.', unit) : undefined
              }
            >
              {form.per === 'serving' && (
                <FormRow label={t('Serving size')} htmlFor="of-ss" unit={unit} check={doubtful('serving')}>
                  <NumberField
                    id="of-ss"
                    className="food-form-n"
                    value={form.servingSize}
                    nullable
                    onChange={v => {
                      settle('serving')
                      set({ servingSize: v })
                    }}
                  />
                </FormRow>
              )}
              {LABEL_FIELDS.map(f => (
                <FormRow
                  key={f.key}
                  label={fieldLabel(f.key)}
                  htmlFor={'of-' + f.key}
                  unit={f.unit === 'kcal' ? energyUnitLabel() : f.unit}
                  check={doubtful(f.key)}
                >
                  {/* the energy is typed in kcal or kJ, as the settings say, and kept in kcal */}
                  <NumberField
                    id={'of-' + f.key}
                    className="food-form-n"
                    value={f.key === 'energy' ? shownEnergy(form.values.energy) : (form.values[f.key] ?? null)}
                    nullable
                    placeholder="–"
                    onChange={v =>
                      setValue(
                        f.key,
                        f.key === 'energy' && v != null && eu === 'kj' ? Math.round((v / KJ_PER_KCAL) * 100) / 100 : v
                      )
                    }
                  />
                </FormRow>
              ))}
            </Section>
          </fieldset>

          <Section title={t('Portions')} footer={t('A serving and the package become choices when you log it.')}>
            <FormRow label={t('Serving name')} htmlFor="of-sl">
              <TextField
                id="of-sl"
                className="food-form-in"
                value={form.servingLabel}
                maxLength={80}
                placeholder={t('serving')}
                onChange={(e: ChangeEvent<HTMLInputElement>) => set({ servingLabel: e.target.value })}
              />
            </FormRow>
            {form.per === '100' && (
              <FormRow label={t('Serving size')} htmlFor="of-ss2" unit={unit}>
                <NumberField
                  id="of-ss2"
                  className="food-form-n"
                  value={form.servingSize}
                  nullable
                  placeholder="–"
                  onChange={v => set({ servingSize: v })}
                />
              </FormRow>
            )}
            <FormRow label={t('Package size')} htmlFor="of-pkg" unit={unit}>
              <NumberField
                id="of-pkg"
                className="food-form-n"
                value={form.packageSize}
                nullable
                placeholder="–"
                onChange={v => set({ packageSize: v })}
              />
            </FormRow>
          </Section>

          {problem === 'energy' && form.name.trim() && (
            <p className="muted small food-note">{t('Energy is needed: the label always states it.')}</p>
          )}
          {problem === 'barcode' && (
            <p className="muted small food-note">{t('That is not a valid barcode. Check the digits and try again.')}</p>
          )}
          {problem === 'serving' && (
            <p className="muted small food-note">{t('Enter the serving size the values are for.')}</p>
          )}
          <div style={{ height: 8 }} />
          <Button variant="primary" onClick={save} disabled={busy || !!reading || !!problem}>
            {isNew ? t('Add to your foods') : t('Save')}
          </Button>
          {food && (
            <>
              <div style={{ height: 10 }} />
              <Button variant="ghost" icon="trash" onClick={remove} disabled={busy}>
                {t('Delete')}
              </Button>
              <div style={{ height: 8 }} />
              <Duplicates food={food} onHidden={() => nav(back, { replace: true })} />
            </>
          )}
        </>
      )}
    </div>
  )
}
