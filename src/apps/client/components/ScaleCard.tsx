// The weigh-in on the screen: comes by itself when somebody steps on the scale (Settings → Your
// scale), counts, shows the result, saved or with the question whose it is, and goes away again. Over
// every screen, but never over a running workout: then the scale is not listened to at all
// (store/useScale.ts).
//
// Rendered in App.tsx: a fixed element would ride along with a page's own fade-in.
import { useEffect } from 'react'
import { t } from '@forklift/core/i18n'
import type { WeightUnit } from '@forklift/core/model'
import type { ScaleMissing } from '@forklift/core/scale'
import { useStore } from '../store/useStore.ts'
import {
  dismissScaleCard,
  loadScale,
  setScaleContext,
  useScale,
  type ScaleCardState,
  type ShownReading
} from '../store/useScale.ts'
import { useTape } from '../store/useTape.ts'
import { useScalePerson } from '../lib/scale-person.ts'
import { useScaleChange } from '../lib/scale-lines.ts'
import { movingWeight, ScaleDelta, ScaleFate, scaleNote, ScaleSince, ScaleValues, scaleWeight } from './ScaleValues.tsx'
import Icon from './Icon.tsx'
import './scale.css'

export default function ScaleCard() {
  const ready = useStore(s => s.ready)
  const training = useStore(s => !!s.S.active)
  const tour = useStore(s => s.tourSandbox)
  // One Bluetooth device at a time: the tape of a round goes first, and only while it is on.
  const taping = useTape(s => s.on)
  const unit = useStore(s => s.S.unit) ?? 'kg'
  const user = useStore(s => s.user?.id ?? null)
  const card = useScale(s => s.card)
  const { person, missing } = useScalePerson()
  useEffect(() => {
    void loadScale()
  }, [])
  useEffect(() => {
    setScaleContext({ paused: !ready || training || tour || taping, person, user })
  }, [ready, training, tour, taping, person, user])
  return (
    <>
      {/* Only the result is read out: the counting would be a number every half second. */}
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a live region over the page, not a form result */}
      <div className="vh" role="status">
        {card?.is === 'reading' && said(card.reading, unit)}
      </div>
      {card && !training && <Card card={card} unit={unit} missing={missing} />}
    </>
  )
}

function said(r: ShownReading, unit: WeightUnit): string {
  const weight = t('On the scale: {0}', scaleWeight(r.kg, unit) + ' ' + unit)
  const fate = {
    asked: t('Is this you?'),
    saved: t('Saved'),
    left: t('Not saved'),
    failed: t('Could not save it'),
    light: t('Not saved')
  }
  return weight + '. ' + fate[r.fate]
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
  const note = card.is === 'reading' ? scaleNote(card.reading, missing, unit) : null
  const { change, heightCm } = useScaleChange(card.is === 'reading' ? card.reading : null)
  return (
    <div id="scale-card">
      {/* A tap on it puts it away; the answers stand below, outside that. */}
      <button type="button" className="scale-shut" aria-label={t('Close')} onClick={dismissScaleCard}>
        <span className="scale-top">
          <Icon name="scale" />
          <span>{t('Your scale')}</span>
          <Icon name="xmark" />
        </span>
        {card.is === 'lost' ? (
          <span className="scale-note">{t('The scale went away before it was done. Step on it again.')}</span>
        ) : (
          <span className={'scale-kg' + (card.is === 'counting' ? ' moving' : '')}>
            <span>
              {card.is === 'counting' ? movingWeight(card.kg, unit) : scaleWeight(card.reading.kg, unit)}
              <i> {unit}</i>
            </span>
            <ScaleDelta change={change?.weight} />
          </span>
        )}
        <ScaleSince change={change} />
        {card.is === 'counting' && <span className="scale-note">{t('Stand still for a moment')}</span>}
        {card.is === 'reading' && (
          <ScaleValues reading={card.reading} unit={unit} heightCm={heightCm} change={change} />
        )}
        {note && <span className="scale-note">{note}</span>}
      </button>
      {card.is === 'reading' && <ScaleFate reading={card.reading} />}
    </div>
  )
}
