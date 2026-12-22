// Adding with the camera, or with a picture that is there already: a food's barcode (components/FoodFab.tsx,
// views/FoodBarcode.tsx), and the label of a food or supplement nobody has.
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { barcodePath, canScan, scanFoodBarcode } from '../lib/food-scan.ts'
import { putAway } from '../lib/put-away.ts'
import { askPhoto, keepPhoto } from '../lib/label-scan.ts'
import { menuPopover } from '../sheets.tsx'

type Nav = (to: string) => void
const toast = (msg: string) => useUI.getState().toast(msg)

/** The barcode: scanned in the app, typed or read from a picture on the web (views/FoodBarcode.tsx). */
export async function startBarcode(
  nav: Nav,
  ctx: { date: string | null; meal: string | null; for?: string | null }
): Promise<void> {
  if (!canScan()) {
    nav(barcodePath(null, ctx))
    return
  }
  try {
    const s = await scanFoodBarcode()
    if (s) nav(barcodePath(s.code, { ...ctx, format: s.format }))
  } catch (e) {
    // a scanner that will not start still leaves typing the code
    toast((e as Error).message)
    nav(barcodePath(null, ctx))
  }
}

/** Putting shopping away: one barcode after the other into the pantry, without leaving the camera. A
 *  browser has no scanner that stays open: there a code is typed, one at a time. */
export async function startPutAway(
  nav: Nav,
  ctx: { date: string | null; meal: string | null; to: string; tab: string | null }
): Promise<void> {
  if (!canScan()) return nav(barcodePath(null, ctx))
  try {
    const { fill } = await putAway()
    if (fill) nav(barcodePath(fill, ctx))
  } catch (e) {
    toast((e as Error).message)
    nav(barcodePath(null, ctx))
  }
}

/** The label of something nobody has: photographed or picked first, then its form opens and reads it.
 *  Without a photo the form opens too: the label can be typed there. */
export function startLabel(button: HTMLElement, nav: Nav, to: string): void {
  const start = async (from: 'camera' | 'files') => {
    const photo = await askPhoto(from, to)
    if (photo) keepPhoto(photo)
    nav(to)
  }
  menuPopover(button, t('Scan the label'), [
    { icon: 'camera', label: t('Take a photo'), onClick: () => start('camera') },
    { icon: 'image', label: t('Choose from gallery'), onClick: () => start('files') }
  ])
}
