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

/** The round at one spot, with the number that is typed and not saved yet: where a photo goes that was taken while Android
    had closed the app (lib/label-scan.ts). */
export const spotPath = (spot: string, typed: number | null): string =>
  '/measurements/round?' + new URLSearchParams({ spot, ...(typed === null ? {} : { typed: String(typed) }) }).toString()

/** An older server would throw the pictures away, and show the notes to API tokens: with one of those neither is offered.
    One not known yet (no connection at the start) may keep them. */
export const useKeepsPlaces = (): boolean => useStore(s => !s.user || !s.config?.media || !!s.config.media.spots)

// Making a picture small takes a moment, and the sheet can be gone by then, or open again. So the pictures are counted as they
// are taken, and this is the latest one kept at each spot.
let taken = 0
const latest = new Map<string, number>()
const account = () => useStore.getState().user?.id ?? null

export function useSpotPhoto() {
  const { pick, busy, note, canAdd } = useMediaPicker()
  const keep = async (spot: string, photo: File): Promise<void> => {
    const turn = ++taken
    const owner = account()
    const m = await pick(photo)
    if (!m) return
    if (m.kind !== 'image') return useUI.getState().toast(t('That is not a photo.'))
    // One taken after it is there already, or somebody else has signed in: it is not theirs.
    if (turn < (latest.get(spot) ?? 0) || (owner && owner !== account())) return
    latest.set(spot, turn)
    editGymRecords((s: State) => setPlacePhoto(s, spot, m, Date.now()))
    void syncMedia({ force: true })
  }
  /** `note`: where the picture will be, or why there can be none; null when there is nothing to say. */
  return { keep, busy, canAdd, note }
}
