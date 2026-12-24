// Keeping a picture of where the tape was (core measure-place.ts): made small on this phone first, which also leaves out
// where it was taken, then sent like every other photo, at once or when there is a connection.
import { t } from '@forklift/core/i18n'
import { setPlacePhoto } from '@forklift/core/measure-place'
import type { State } from '@forklift/core/model'
import { syncMedia } from '../lib/media-sync.ts'
import { editGymRecords } from '../store/gym-records.ts'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { useMediaPicker } from './CustomMediaField.tsx'

/** The round at one spot: where a photo goes that was taken while Android had closed the app (lib/label-scan.ts). */
export const spotPath = (spot: string): string => '/measurements/round?spot=' + encodeURIComponent(spot)

export function useSpotPhoto() {
  const { pick, busy, note, canAdd, showAdd, storable } = useMediaPicker()
  // An older server would throw the file away again. One not known yet (no connection at the start) may keep it.
  const kept = useStore(s => !s.user || !s.config?.media || !!s.config.media.spots)
  const keep = async (spot: string, photo: File): Promise<void> => {
    const m = await pick(photo)
    if (!m) return
    if (m.kind !== 'image') return useUI.getState().toast(t('That is not a photo.'))
    editGymRecords((s: State) => setPlacePhoto(s, spot, m, Date.now()))
    void syncMedia({ force: true })
  }
  return {
    keep,
    busy,
    canAdd: canAdd && kept,
    /** Where the picture will be, or why there can be none; null when there is nothing to say. */
    note: kept || !showAdd || !storable ? note : t('Your server does not store photos and videos yet.')
  }
}
