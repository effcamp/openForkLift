// A food's own page (docs/design/FOOD_DETAILS.md): what was on its package, for when that is gone, with
// this person's note, pictures and names for it. It opens from the sheet a food opens in, so from the pantry, a list
// or the diary (`?from=` is the way back). What is wrong or missing is put right in the form of a food
// of one's own (OwnFood.tsx): theirs is changed, a catalogue food gets their own version.
import { useState, type ChangeEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { t } from '@forklift/core/i18n'
import { fmtNum } from '@forklift/core/format'
import { FoodNamesField } from '../components/FoodNames.tsx'
import { FoodPictures } from '../components/FoodPictures.tsx'
import { Per100, sourceLabel } from '../components/FoodProductCard.tsx'
import { LoadError, PageHeader } from '../components/PageHeader.tsx'
import { PantryButton } from '../components/PantryActions.tsx'
import { VolumeWeightForm, saidText } from '../components/VolumeWeight.tsx'
import { Button, Row, Section, TextArea } from '../components/ui.tsx'
import { cameFrom, correctPath } from '../lib/food-tabs.ts'
import { basisOf, portionLabel } from '../lib/food-amount.ts'
import { foodQuery } from '../lib/food-queries.ts'
import { realName, shownName } from '../lib/food-names.ts'
import { keptNote } from '../lib/label-scan.ts'
import { leave, useUnsaved } from '../lib/unsaved.ts'
import { foodDetails, useFoodDetails } from '../store/useFoodDetails.ts'
import { useShownNames } from '../store/useFoodNames.ts'
import { useFoodWeights } from '../store/useFoodWeights.ts'
import { useUI } from '../store/useUI.ts'
import type { Food } from '@forklift/contract/food/types'
import './food.css'

interface NoteProps {
  foodId: string
  note: string | null
  /** as in the box, null while that is the saved one */
  typed: string | null
  setTyped: (text: string | null) => void
}
function Note({ foodId, note, typed, setTyped }: NoteProps) {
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

/** What a volume of it weighs, for this person: said here or where it was needed, and changed here. */
function VolumeLine({ f }: { f: Food }) {
  const { weights, served } = useFoodWeights()
  const names = useShownNames()
  const [asking, setAsking] = useState(false)
  const said = weights.get(f.id)
  if (!served || f.basisUnit === 'serving') return null
  // the catalogue knows it, or the label says both
  if (!said && f.density) return null
  return (
    <Section title={t('Volume and weight')}>
      {asking ? (
        <div className="lrow">
          <span className="lrow-m">
            <VolumeWeightForm
              foodId={f.id}
              name={shownName(names, f.id, f.name)}
              basis={basisOf(f)}
              said={said}
              done={() => setAsking(false)}
            />
          </span>
        </div>
      ) : (
        <Row
          title={said ? saidText(said) : t('What does a cup weigh?')}
          subtitle={said ? t('Your own answer. Tap to change it.') : t('Say it once, and grams, ml and cups all work.')}
          onClick={() => setAsking(true)}
        />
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

/** The pictures and the note. The note only once the server said it, so that one is not written over unseen,
 *  or when this phone holds one: waiting to be sent, or typed before Android closed the app behind its camera. */
function Own({ id, f }: { id: string; f: Food | undefined }) {
  const names = useShownNames()
  const name = f ? shownName(names, f.id, f.name) : t('Food')
  const { note, pictures, known, served, error } = useFoodDetails(id)
  const [typed, setTyped] = useState(keptNote)
  if (!served) return null
  return (
    <>
      <FoodPictures foodId={id} name={name} pictures={pictures} typed={typed} />
      <FoodNamesField foodId={id} />
      {(known || note !== null || typed !== null) && <Note foodId={id} note={note} typed={typed} setTyped={setTyped} />}
      {/* the food did not load either: that is said above */}
      {f && !known && error && <p className="muted small food-note">{error.message}</p>}
    </>
  )
}

/** What can be done with it. A server that keeps no details keeps no versions either. */
function More({ f, from }: { f: Food; from: string }) {
  const nav = useNavigate()
  const { served } = useFoodDetails(f.id)
  const own = f.source === 'user'
  const edit = () => leave(() => void nav(correctPath(f, from), { replace: true }))
  return (
    <>
      <div className="food-product-more">
        <PantryButton food={f} large />
        {(own || served) && (
          <Button variant="tinted" icon="pencil" onClick={edit}>
            {own ? t('Edit') : t('Correct it')}
          </Button>
        )}
      </div>
      {(own || served) && <About f={f} own={own} />}
    </>
  )
}

/** Where it is from, after its real name when it is shown by one of one's own: "biscuits · Open Food Facts". */
const about = (f: Food, real: string | null): string | null =>
  real ? [real, f.source === 'off' ? 'Open Food Facts' : sourceLabel(f)].filter(Boolean).join(' · ') : sourceLabel(f)

export default function FoodDetails() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const from = cameFrom(params) ?? '/food/foods'
  const names = useShownNames()
  const { data: f, error, errorUpdateCount, refetch } = useQuery(foodQuery(id))
  // no connection, not a food that is gone: its note and pictures may still wait on this phone. Counted,
  // as the error itself goes while it is tried again, and what is typed must not
  const away = errorUpdateCount > 0 && (error as { status?: number } | null)?.status !== 404
  return (
    <div className="narrow food">
      <PageHeader
        back={from}
        from={t('Back')}
        title={f ? shownName(names, f.id, f.name) : t('Food')}
        sub={f && about(f, realName(names, f.id, f.name))}
      />
      {!f && error && <LoadError error={error} retry={() => void refetch()} />}
      {!f && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {(!!f || away) && <Own key={id} id={id} f={f} />}
      {f && (
        <>
          <Package f={f} />
          <VolumeLine f={f} />
          <Per100 food={f} />
          <More f={f} from={from} />
        </>
      )}
    </div>
  )
}
