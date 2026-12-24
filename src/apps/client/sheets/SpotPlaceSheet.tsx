import { useRef, useState } from 'react'
import { t } from '@forklift/core/i18n'
import { keptPlace, PLACE_NOTE_MAX, setPlaceNote } from '@forklift/core/measure-place'
import { spotLabel } from '@forklift/core/measure-round'
import type { State } from '@forklift/core/model'
import { spotPath, useSpotPhoto } from '../components/spot-photo.ts'
import { SpotPhoto } from '../components/SpotPlace.tsx'
import { Button } from '../components/ui.tsx'
import { askPhoto } from '../lib/label-scan.ts'
import { useKeepOnClose } from '../lib/use-keep-on-close.ts'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'
import { editGymRecords } from '../store/gym-records.ts'
import { useStore } from '../store/useStore.ts'
import { ui } from './shared.ts'

/* Where exactly the tape goes at a spot (#552): a picture with the tape on, and a few words. The first picture stays until
   somebody asks to replace it, so that the place doesn't wander (core measure-place.ts). */
function SpotPlace({ spot, typed, close }: { spot: string; typed: number | null; close: () => void }) {
  const place = keptPlace(
    useStore(s => s.S),
    spot
  )
  const { keep, busy, canAdd, note: where } = useSpotPhoto()
  const [replacing, setReplacing] = useState(false)
  const [note, setNote] = useState(place.note)
  const field = useRef<HTMLTextAreaElement>(null)
  const onFocus = useSheetKeyboard(field)
  // Only what is typed here is written: another device may have changed the note while this is open.
  const [touched, setTouched] = useState(false)
  const write = () => {
    if (touched) editGymRecords((s: State) => setPlaceNote(s, spot, note, Date.now()))
  }
  const leave = useKeepOnClose([note, touched], write)

  const ask = async (from: 'camera' | 'files') => {
    // Android may close the app behind its camera: what is typed is kept before that.
    write()
    const photo = await askPhoto(from, spotPath(spot, typed))
    if (!photo) return
    await keep(spot, photo)
    setReplacing(false)
  }
  const adding = !place.photo || replacing
  return (
    <>
      <h3>{t('{0}: the exact place', t(spotLabel(spot)))}</h3>
      <div className="spot-place own-place">
        {place.photo && <SpotPhoto spot={spot} photo={place.photo} />}
        {adding && canAdd && (
          <p className="small muted">
            {place.photo
              ? t('The new picture takes the place of this one.')
              : t('A picture with the tape on. The round shows it each time, so that you find the same place again.')}
          </p>
        )}
        {busy ? (
          <output className="small muted">{t('Loading…')}</output>
        ) : adding ? (
          canAdd && (
            <div className="spot-place-add">
              <Button variant="tinted" icon="camera" onClick={() => void ask('camera')}>
                {t('Take a picture')}
              </Button>
              <Button variant="tinted" icon="image" onClick={() => void ask('files')}>
                {t('From gallery')}
              </Button>
            </div>
          )
        ) : (
          canAdd && (
            <Button size="sm" variant="ghost" onClick={() => setReplacing(true)}>
              {t('Replace the picture')}
            </Button>
          )
        )}
        {where && <p className="small muted">{where}</p>}
      </div>
      <label className="spot-place-note own-place">
        <span className="small muted">{t('Note')}</span>
        <textarea
          ref={field}
          className="input"
          rows={2}
          maxLength={PLACE_NOTE_MAX}
          value={note}
          placeholder={spot.startsWith('thigh') ? t('15 cm above the kneecap') : t('What you find the place by')}
          onFocus={onFocus}
          onChange={e => {
            setNote(e.target.value)
            setTouched(true)
          }}
        />
      </label>
      <div style={{ height: 18 }} />
      <Button
        variant="primary"
        disabled={busy}
        onClick={() => {
          leave()
          write()
          close()
        }}
      >
        {t('Done')}
      </Button>
    </>
  )
}
/** `typed`: the number in the round's field that is not saved yet. */
export const spotPlaceSheet = (spot: string, typed: number | null) =>
  ui().openSheet(close => <SpotPlace spot={spot} typed={typed} close={close} />)
