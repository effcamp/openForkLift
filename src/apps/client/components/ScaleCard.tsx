// The weigh-in on the screen: comes by itself when somebody steps on the scale (Settings → Your
// scale), counts, shows the result and goes away again. Over every screen, but never over a running
// workout: then the scale is not listened to at all (store/useScale.ts).
//
// Rendered in App.tsx: a fixed element would ride along with a page's own fade-in.
import { useEffect } from 'react'
import { t } from '@forklift/core/i18n'
import type { WeightUnit } from '@forklift/core/model'
import type { ScaleMissing } from '@forklift/core/scale'
import { useStore } from '../store/useStore.ts'
import { dismissScaleCard, loadScale, setScaleContext, useScale, type ScaleCardState } from '../store/useScale.ts'
import { useScalePerson } from '../lib/scale-person.ts'
import { movingWeight, scaleNote, ScaleValues, scaleWeight } from './ScaleValues.tsx'
import Icon from './Icon.tsx'
import './scale.css'

export default function ScaleCard() {
  const ready = useStore(s => s.ready)
  const training = useStore(s => !!s.S.active)
  const unit = useStore(s => s.S.unit) ?? 'kg'
  const weighIns = useStore(s => s.S.bodyweight)
  const card = useScale(s => s.card)
  const { person, missing } = useScalePerson()
  useEffect(() => {
    void loadScale()
  }, [])
  useEffect(() => {
    setScaleContext({ paused: !ready || training, unit, person, weighIns })
  }, [ready, training, unit, person, weighIns])
  // Gone from the app altogether (never, but for the tests): the scale is let go as well.
  useEffect(() => () => setScaleContext({ paused: true, unit: 'kg', person: null, weighIns: undefined }), [])
  return (
    <>
      {/* Only the result is read out: the counting would be a number every half second. */}
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a live region over the page, not a form result */}
      <div className="vh" role="status">
        {card?.is === 'reading' && t('On the scale: {0}', scaleWeight(card.reading.kg, unit) + ' ' + unit)}
      </div>
      {card && !training && <Card card={card} unit={unit} missing={missing} />}
    </>
  )
}

function Card({
  card,
  unit,
  missing
}: {
  card: NonNullable<ScaleCardState>
  unit: WeightUnit
  missing: ScaleMissing[]
}) {
  const note = card.is === 'reading' ? scaleNote(card.reading, missing) : null
  return (
    <button type="button" id="scale-card" aria-label={t('Close')} onClick={dismissScaleCard}>
      <span className="scale-top">
        <Icon name="scale" />
        <span>{t('Your scale')}</span>
        <Icon name="xmark" />
      </span>
      {card.is === 'lost' ? (
        <span className="scale-note">{t('The scale went away before it was done. Step on it again.')}</span>
      ) : (
        <span className={'scale-kg' + (card.is === 'counting' ? ' moving' : '')}>
          {card.is === 'counting' ? movingWeight(card.kg, unit) : scaleWeight(card.reading.kg, unit)}
          <i> {unit}</i>
        </span>
      )}
      {card.is === 'counting' && <span className="scale-note">{t('Stand still for a moment')}</span>}
      {card.is === 'reading' && <ScaleValues reading={card.reading} unit={unit} />}
      {note && <span className="scale-note">{note}</span>}
      <span className="scale-try">{t('Try-out: nothing is saved')}</span>
    </button>
  )
}
