// The two ways to add a food with the camera, from a meal's + (views/FoodAdd.tsx): its barcode, or
// the nutrition label of one nobody has.
import { useUI } from '../store/useUI.ts'
import { barcodePath, canScan, scanFoodBarcode } from '../lib/food-scan.ts'
import { askPhoto, keepPhoto } from '../lib/label-scan.ts'

type Nav = (to: string) => void
const toast = (msg: string) => useUI.getState().toast(msg)

/** The barcode: scanned in the app, typed on the web (views/FoodBarcode.tsx). */
export async function startBarcode(nav: Nav, ctx: { date: string | null; meal: string | null }): Promise<void> {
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

/** The label of a food nobody has: photographed first, then the form opens and reads it. Without a
 *  photo the form opens too: there a photo can be chosen, or the label typed. */
export async function startLabel(nav: Nav, to: string): Promise<void> {
  const photo = await askPhoto('camera', to)
  if (photo) keepPhoto(photo)
  nav(to)
}
