// Where the tape was at a spot (#552), in the guided round: one's own picture beside the drawing, the note under the words,
// and the way to both (sheets/SpotPlaceSheet.tsx).
import { fmtDate } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { keptPlace, setPlacePhoto } from '@forklift/core/measure-place'
import { spotLabel } from '@forklift/core/measure-round'
import type { MediaRef } from '@forklift/core/media-refs'
import type { State } from '@forklift/core/model'
import { dayOf } from '@forklift/core/time'
import { editGymRecords } from '../store/gym-records.ts'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { MediaView, useMediaUrl } from './CustomMedia.tsx'
import Icon from './Icon.tsx'
import { MediaViewer } from './MediaViewer.tsx'

/** The day a picture was taken, as it is said. */
export const takenOn = (photo: MediaRef): string => (photo.at ? fmtDate(dayOf(photo.at), false, true) : '')

function Viewer({ spot, close }: { spot: string; close: () => void }) {
  const { photo } = keptPlace(
    useStore(s => s.S),
    spot
  )
  const name = t('Where the tape was: {0}', t(spotLabel(spot)))
  return (
    <MediaViewer
      list={photo ? [photo] : []}
      index={0}
      title={name}
      ask={t('Remove this picture?')}
      onRemove={() => {
        editGymRecords((s: State) => setPlacePhoto(s, spot, null, Date.now()))
        return true
      }}
      close={close}
    >
      {m => <MediaView key={m.hash} m={m} cls="exmedia viewer own-place" name={name} />}
    </MediaViewer>
  )
}

/** The picture; a tap shows all of it. */
export function SpotPhoto({ spot, photo }: { spot: string; photo: MediaRef }) {
  const { url, status } = useMediaUrl(photo.poster ?? photo)
  const away = url || status === 'loading' ? '' : t('Not on this phone yet')
  return (
    <button
      type="button"
      className="spot-photo own-place"
      aria-label={[t('Your picture of {0}', takenOn(photo)), away].filter(Boolean).join(', ')}
      onClick={() =>
        useUI.getState().openSheet((close: () => void) => <Viewer spot={spot} close={close} />, { kind: 'viewer' })
      }
    >
      {url ? (
        <img src={url} alt="" draggable={false} decoding="async" />
      ) : (
        <span className="spot-photo-none">
          <Icon name="image" />
          {away}
        </span>
      )}
      <span className="spot-photo-day">{takenOn(photo)}</span>
    </button>
  )
}
