// A food's own page (docs/design/FOOD_DETAILS.md): what was on its package, for when that is gone, with
// this person's note and pictures. It opens from the sheet a food opens in, so from the pantry, a list
// or the diary (`?from=` is the way back). What is wrong or missing is put right in the form of a food
// of one's own (OwnFood.tsx): theirs is changed, a catalogue food gets their own version.
import { useState, type ChangeEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { FoodPictures } from '../components/FoodPictures.tsx'
import { Per100, sourceLabel } from '../components/FoodProductCard.tsx'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import { PantryButton } from '../components/PantryActions.tsx'
import { Button, Section, TextArea } from '../components/ui.tsx'
import { cameFrom, correctPath } from '../lib/food-tabs.ts'
import { portionLabel } from '../lib/food-amount.ts'
import { foodQuery } from '../lib/food-queries.ts'
import { leave, useUnsaved } from '../lib/unsaved.ts'
import { foodDetails, useFoodDetails } from '../store/useFoodDetails.ts'
import { useUI } from '../store/useUI.ts'
import type { Food } from '@forklift/contract/food/types'
import './food.css'

function Note({ foodId, note }: { foodId: string; note: string | null }) {
  const [typed, setTyped] = useState<string | null>(null)
  const was = note ?? ''
  const changed = typed !== null && typed.trim() !== was
  useUnsaved(changed)
  const save = () => {
    void foodDetails.note(foodId, (typed ?? '').trim())
    setTyped(null)
    useUI.getState().toast(typed?.trim() ? t('Note saved') : t('Note deleted'))
  }
  return (
    <section className="fnote">
      <h2 className="sect-t">
        <label htmlFor="fnote">{t('Note')}</label>
      </h2>
      <TextArea
        id="fnote"
        rows={Math.min(8, Math.max(2, (typed ?? was).split('\n').length))}
        maxLength={2000}
        value={typed ?? was}
        placeholder={t('Where it is kept, how you like it, where to buy it')}
        onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setTyped(e.target.value)}
      />
      {changed && (
        <Button size="sm" variant="primary" onClick={save}>
          {t('Save note')}
        </Button>
      )}
    </section>
  )
}

function Line({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="lrow fline">
      <span className="lrow-t">{name}</span>
      <span className={'fline-v' + (children ? '' : ' muted')}>{children || t('Not known')}</span>
    </div>
  )
}

/** What the package says. */
function Package({ f }: { f: Food }) {
  const each = f.servings.filter(s => s.unit !== 'serving').map(s => portionLabel(s.label, s.quantity, s.unit))
  const whole = f.packageQuantity ? `${fmtNum(f.packageQuantity)} ${f.packageUnit ?? f.basisUnit}` : null
  return (
    <Section title={t('On the package')}>
      <Line name={t('Brand')}>{f.brand}</Line>
      <Line name={t('Serving')}>{each.length > 0 && each.map(x => <span key={x}>{x}</span>)}</Line>
      <Line name={t('Whole package')}>{whole}</Line>
      {f.barcode && <Line name={t('Barcode')}>{f.barcode}</Line>}
      {f.ingredientsText && (
        <div className="lrow fline-long">
          <span className="lrow-t">{t('Ingredients')}</span>
          <span>{f.ingredientsText}</span>
        </div>
      )}
    </Section>
  )
}

/** What correcting it does, or that this is a corrected one. */
function About({ f, own }: { f: Food; own: boolean }) {
  const text = !own
    ? t(
        'Something wrong or missing? “Correct it” makes your own version, which takes its place. Days you logged keep their numbers.'
      )
    : f.copyOf
      ? t('This is your version. Delete it under “Edit” and the food as it was before comes back.')
      : null
  return text && <p className="muted small food-note">{text}</p>
}

/** The pictures and the note. The note only once the server said it, so that one is not written over unseen. */
function Own({ id, name }: { id: string; name: string }) {
  const { note, pictures, known, served, error } = useFoodDetails(id)
  if (!served) return null
  return (
    <>
      <FoodPictures foodId={id} name={name} pictures={pictures} />
      {(known || note !== null) && <Note foodId={id} note={note} />}
      {!known && error && <p className="muted small food-note">{error.message}</p>}
    </>
  )
}

export default function FoodDetails() {
  const nav = useNavigate()
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const from = cameFrom(params) ?? '/food/foods'
  const { data: f, error, refetch } = useQuery(foodQuery(id))
  const own = f?.source === 'user'
  return (
    <div className="narrow food">
      <PageHeader back={from} from={t('Back')} title={f?.name ?? t('Food')} sub={f && sourceLabel(f)} />
      {!f && error && <LoadError error={error} retry={() => void refetch()} />}
      {!f && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {f && (
        <>
          <Own id={id} name={f.name} />
          <Package f={f} />
          <Per100 food={f} />
          <div className="food-product-more">
            <PantryButton food={f} large />
            <Button
              variant="tinted"
              icon="pencil"
              onClick={() => leave(() => void nav(correctPath(f, from), { replace: true }))}
            >
              {own ? t('Edit') : t('Correct it')}
            </Button>
          </div>
          <About f={f} own={own} />
        </>
      )}
    </div>
  )
}
