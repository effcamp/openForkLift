// A food of your own: a product the catalogue does not have, typed from its label (nutrition's
// contribute page, without the review queue: one owner, so it is in search at once). Open one
// you added to change or delete it, and to see whether the catalogue has the same food already
// (duplicates): keep only that one and yours leaves search and your list, nothing is deleted.
// The label can be photographed instead (lib/label-scan.ts): the form is then filled with what was
// read, the photo beside it to compare, and the lines to look at twice marked.
// A barcode nobody knew opens it as /food/foods/new?barcode=…: saved, it goes back to the
// barcode's screen (FoodBarcode.tsx), which finds it now and logs it. Opened with ?for= (a recipe's
// Label, lib/recipe-draft.ts), the saved food goes into that recipe instead; with ?to=pantry, there.
// ?copy= is "Correct it" on a catalogue food's page (FoodDetails.tsx): the form starts from that food and
// saves this person's own version of it (docs/design/FOOD_DETAILS.md). ?details= leads back to the page.
import { useState, type ChangeEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import {
  LABEL_FIELDS,
  bodyFromForm,
  emptyForm,
  formFromFood,
  doubtsOf,
  formFromLabel,
  formProblem,
  type LabelKey,
  type OwnFoodForm
} from '../lib/own-food.ts'
import { ONCE, createFood, markDuplicate, updateFood } from '../lib/food-queries.ts'
import { trpc } from '../lib/query.ts'
import { energyText, energyUnitLabel, macroLabel, nutrientLabel } from '../lib/food-labels.ts'
import { realName, shownName } from '../lib/food-names.ts'
import { canonicalBarcode, digitsOnly } from '../lib/food-barcode.ts'
import { barcodePath } from '../lib/food-scan.ts'
import { addToDraft, backToRecipe, recipeFor, useWaitingRecipe } from '../lib/recipe-draft.ts'
import { correcting, detailsPath, foodListPath, forPantry, pantryPath } from '../lib/food-tabs.ts'
import { keptFood } from '../lib/label-scan.ts'
import type { LabelReading } from '../lib/label-parse.ts'
import { BarcodeField } from '../components/BarcodeField.tsx'
import { LabelPhoto, useLabelPhoto } from '../components/LabelPhoto.tsx'
import { askDeleteFood } from '../components/FoodLibraryMenu.tsx'
import { Button, NumberField, Row, Section, Segmented, Switch, TextField } from '../components/ui.tsx'
import type { Food } from '@forklift/contract/food/types'
import { todayISO } from '@forklift/core/format'
import { energyIn, KJ_PER_KCAL } from '@forklift/core/food-prefs'
import { dayFrom, mealFor } from '../lib/food-day.ts'
import { mealClock } from '../lib/meal-clock.ts'
import { logProduct } from '../components/FoodProductCard.tsx'
import { putInPantry } from '../components/PantryActions.tsx'
import { mediaErrorText } from '../components/CustomMediaField.tsx'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import { sameForm, useUnsaved } from '../lib/unsaved.ts'
import { useDiaryDay, useFoodPrefs } from '../store/useFood.ts'
import { detailsMoved, foodDetails, useKeepsPictures } from '../store/useFoodDetails.ts'
import { namesMoved, useShownNames } from '../store/useFoodNames.ts'
import { weightsMoved } from '../store/useFoodWeights.ts'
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
  const names = useShownNames()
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
      toast(t('Yours is hidden. {0} stays.', shownName(names, other.id, other.name)), {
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
            <span className="lrow-t">{shownName(names, f.id, f.name)}</span>
            <span className="lrow-s">
              {[
                realName(names, f.id, f.name),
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

type Check = LabelReading['check'][number]
// from a barcode nobody knew: the way back, and where the saved food is logged, is its screen
interface ScanCtx {
  date: string | null
  meal: string | null
  for: string | null
  to: string | null
  tab: string | null
}
/** "Correct it", or Edit from the food's own page: where that page is, and the catalogue food corrected. */
type Correcting = ReturnType<typeof correcting>
const backOf = (scanned: string, scanCtx: ScanCtx, toLog: boolean, dayPath: string, params: URLSearchParams) => {
  if (scanned) return barcodePath(scanned, scanCtx)
  if (scanCtx.for) return backToRecipe(scanCtx.for)
  if (scanCtx.to) return pantryPath(params)
  return toLog ? dayPath : foodListPath(params, 'mine')
}
const fromOf = (scanCtx: ScanCtx) => (scanCtx.for ? t('Recipe') : scanCtx.to ? t('Pantry') : t('Your foods'))
/** Puts the saved food where the form was opened for, says so, and answers where to go. */
function savedTo(
  saved: Food,
  o: {
    isNew: boolean
    scanned: string
    scanCtx: ScanCtx
    params: URLSearchParams
    back: string
    details: Correcting['details']
  }
): string {
  if (o.details) {
    toast(t('Saved'))
    return detailsPath(saved.id, o.details)
  }
  if (o.scanCtx.to) {
    putInPantry(saved)
    return pantryPath(o.params)
  }
  const found = o.scanned && saved.barcode
  const added = !found && o.scanCtx.for && addToDraft(o.scanCtx.for, saved)
  toast(added ? t('Added to your foods and the recipe') : o.isNew ? t('Added to your foods') : t('Saved'))
  return found ? barcodePath(found, o.scanCtx) : o.back
}
/** `there`: the food to change has loaded. What was typed before Android closed the app shows without
 *  it, and is not saved over it unseen. */
const problemOf = (form: OwnFoodForm | null, badCode: boolean, there: boolean) =>
  form && there ? (formProblem(form) ?? (badCode ? 'barcode' : null)) : 'name'

function DetailFields({ form, set }: { form: OwnFoodForm; set: (p: Partial<OwnFoodForm>) => void }) {
  return (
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
        <BarcodeField id="of-bc" value={form.barcode ?? ''} form={form} onChange={v => set({ barcode: v || null })} />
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
  )
}

function NutritionFields({
  form,
  set,
  unit,
  reading,
  doubtful,
  settle,
  setValue
}: {
  form: OwnFoodForm
  set: (p: Partial<OwnFoodForm>) => void
  unit: string
  reading: boolean
  doubtful: (k: Check) => boolean
  settle: (k: Check) => void
  setValue: (key: LabelKey, v: number | null) => void
}) {
  const eu = useFoodPrefs().energyUnit
  const shownEnergy = (kcal: number | null | undefined) =>
    kcal == null ? null : eu === 'kj' ? Math.round(energyIn(kcal, eu) * 10) / 10 : kcal
  return (
    <>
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
      <fieldset className="food-form-set" disabled={reading}>
        <Section
          footer={form.per === 'serving' ? t('Saved per 100 {0}, worked out from the serving size.', unit) : undefined}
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
    </>
  )
}

function PortionFields({
  form,
  set,
  unit
}: {
  form: OwnFoodForm
  set: (p: Partial<OwnFoodForm>) => void
  unit: string
}) {
  return (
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
  )
}

// What still keeps the food from saving.
function ProblemNote({ problem, named }: { problem: ReturnType<typeof problemOf>; named: boolean }) {
  return (
    <>
      {problem === 'energy' && named && (
        <p className="muted small food-note">{t('Energy is needed: the label always states it.')}</p>
      )}
      {problem === 'barcode' && (
        <p className="muted small food-note">{t('That is not a valid barcode. Check the digits and try again.')}</p>
      )}
      {problem === 'serving' && (
        <p className="muted small food-note">{t('Enter the serving size the values are for.')}</p>
      )}
    </>
  )
}

// What the address says: the food, or a new one, and where it came from.
function useOwnFoodRoute() {
  const { id } = useParams<{ id: string }>()
  const [params] = useSearchParams()
  const isNew = !id || id === 'new'
  // from a barcode nobody knew: the way back, and where the saved food is logged, is its screen
  const scanned = isNew ? digitsOnly(params.get('barcode') ?? '') : ''
  // finding an ingredient: the recipe it goes into
  const scanCtx: ScanCtx = {
    date: params.get('date'),
    meal: params.get('meal'),
    for: isNew ? recipeFor(params) : null,
    to: isNew && forPantry(params) ? 'pantry' : null,
    tab: params.get('tab')
  }
  // from the diary's +, Label: the food was photographed to be eaten, so saved, it is logged
  const toLog = isNew && params.get('log') === '1'
  const today = todayISO()
  const date = dayFrom(params.get('date'), today)
  const dayPath = date === today ? '/food' : `/food?date=${date}`
  const { details, copy } = correcting(params)
  const of = isNew ? copy : (id ?? null)
  const back = details && of ? detailsPath(of, details) : backOf(scanned, scanCtx, toLog, dayPath, params)
  return { id: of, params, isNew, scanned, scanCtx, toLog, date, back, details, copy: isNew ? copy : null }
}
const openedForm = (blank: boolean, scanned: string, food: Food | undefined): OwnFoodForm | null =>
  blank ? { ...emptyForm(), barcode: scanned || null } : food ? formFromFood(food) : null

/** Whether the label's photo stays with the food, and keeping it once the food is saved. */
function useKeptPhoto(photo: File | undefined) {
  const offered = useKeepsPictures() && !!photo
  const [on, setOn] = useState(true)
  return {
    row: offered && (
      <Section>
        <Row title={t('Keep this photo with the food')} subtitle={t('Your note and pictures are under Details.')}>
          <Switch checked={on} onChange={setOn} />
        </Row>
      </Section>
    ),
    keep: (foodId: string) => {
      if (offered && on) foodDetails.addPicture(foodId, photo).catch(e => toast(mediaErrorText(e as Error)))
    }
  }
}

/** What the page is called, what it says first, and its button. */
const wordsOf = (isNew: boolean, copy: string | null) =>
  copy
    ? {
        title: t('Correct it'),
        hint: t('Photograph the nutrition table to fill in the numbers, or change what is wrong below.'),
        save: t('Save as your version')
      }
    : isNew
      ? {
          title: t('New food'),
          hint: t('Photograph the nutrition table, or type it as the label prints it.'),
          save: t('Add to your foods')
        }
      : {
          title: t('Edit food'),
          hint: t('Photograph the nutrition table to fill in the numbers, or change them below.'),
          save: t('Save')
        }

export default function OwnFood() {
  const nav = useNavigate()
  const { id, params, isNew, scanned, scanCtx, toLog, date, back, details, copy } = useOwnFoodRoute()
  const words = wordsOf(isNew, copy)
  const day = useDiaryDay(date)
  const {
    data: food,
    error,
    refetch
  } = useQuery(trpc.food.foods.get.queryOptions({ id: id ?? '' }, { ...ONCE, enabled: !!id, select: r => r.food }))
  // the food as it was opened, until something is typed
  const opened = openedForm(!id, scanned, food)
  const [edited, setEdited] = useState<OwnFoodForm | null>(keptFood)
  const form = edited ?? opened
  const [busy, setBusy] = useState(false)
  /** read off the photo, and worth a look */
  const [check, setCheck] = useState<LabelReading['check']>([])
  const label = useLabelPhoto({
    of: 'food',
    isNew: true,
    ready: !!form,
    typed: edited,
    onRead: r => {
      const was = form ?? emptyForm()
      setEdited(formFromLabel(was, r))
      setCheck(doubtsOf(was, r))
      return [
        t('Read {0} lines. Compare them with the label before you save.', Object.keys(r.values).length),
        r.columns ? t('This label has two columns: these are the numbers of the first.') : null
      ]
        .filter(Boolean)
        .join(' ')
    }
  })
  const photo = useKeptPhoto(label.scan?.photo)
  const doubtful = (k: LabelReading['check'][number]) => check.includes(k)
  /** A line the person has typed in is no longer in doubt. */
  const settle = (k: LabelReading['check'][number]) => setCheck(c => c.filter(x => x !== k))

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
  useUnsaved(!!edited && !sameForm(edited, opened))
  useWaitingRecipe(scanCtx.for)
  const code = digitsOnly(form?.barcode ?? '')
  const badCode = !!code && !canonicalBarcode(code)
  const problem = problemOf(form, badCode, !id === !food)

  const save = async () => {
    if (!form || problem) return
    setBusy(true)
    try {
      const body = { ...bodyFromForm(form, t('serving'), food), barcode: code || null }
      const saved = isNew ? await createFood({ ...body, ...(copy && { copyOf: copy }) }) : await updateFood(id!, body)
      if (copy) {
        detailsMoved(copy, saved.id)
        weightsMoved(copy, saved.id)
        namesMoved(copy, saved.id)
      }
      photo.keep(saved.id)
      void nav(savedTo(saved, { isNew: isNew && !copy, scanned, scanCtx, params, back, details }), { replace: true })
      if (toLog) {
        const meals = (day?.meals ?? []).map(m => ({ id: m.id, name: m.name }))
        logProduct(saved, {
          date,
          meal: mealFor(meals, params.get('meal'), date, mealClock()),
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
          onAction: () => void nav(barcodePath(known, scanCtx), { replace: true })
        })
      else toast(err.message)
    } finally {
      setBusy(false)
    }
  }
  // the page it was opened from is gone with it: the one before, or that of the food it stood in for
  const afterDelete = (f: Food) => (details ? (f.copyOf ? detailsPath(f.copyOf, details) : details) : back)
  const unit = form?.basisUnit ?? 'g'
  return (
    <div className="narrow food">
      <PageHeader back={back} from={details ? t('Details') : fromOf(scanCtx)} title={words.title} />
      {error && <LoadError error={error} retry={() => void refetch()} />}
      {!form && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {form && (
        <>
          <LabelPhoto
            label={label}
            hint={words.hint}
            none={t(
              'No nutrition table found in this photo. Fill the picture with the table, in good light, and try again.'
            )}
          />
          {photo.row}
          <DetailFields form={form} set={set} />

          <NutritionFields
            form={form}
            set={set}
            unit={unit}
            reading={label.reading}
            doubtful={doubtful}
            settle={settle}
            setValue={setValue}
          />

          <PortionFields form={form} set={set} unit={unit} />

          <ProblemNote problem={problem} named={!!form.name.trim()} />
          <div style={{ height: 8 }} />
          <Button variant="primary" onClick={save} disabled={busy || label.reading || !!problem}>
            {words.save}
          </Button>
          {food && !copy && (
            <>
              <div style={{ height: 10 }} />
              <Button
                variant="ghost"
                icon="trash"
                onClick={() => askDeleteFood(food, () => void nav(afterDelete(food), { replace: true }))}
                disabled={busy}
              >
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
