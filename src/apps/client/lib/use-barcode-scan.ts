// The button that reads a food's barcode instead of typing it (views/FoodBarcode.tsx,
// components/BarcodeField.tsx): the app's scanner, which can take a picture from the gallery too, or
// in a browser, which has no scanner here, a picture. What goes wrong is said in a toast.
import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { t } from '@forklift/core/i18n'
import type { BarcodeFormat } from '@forklift/contract/food/barcode'
import { useUI } from '../store/useUI.ts'
import { canScan, foodBarcodeIn, scanFoodBarcode } from './food-scan.ts'
import { askPhoto } from './label-scan.ts'

/** `onCode` gets the code that was read; it is not called when there was none or it was called off. */
export function useBarcodeScan(onCode: (code: string, format: BarcodeFormat) => void) {
  const here = useLocation()
  const [busy, setBusy] = useState(false)
  const toast = (msg: string) => useUI.getState().toast(msg)

  const scan = async () => {
    setBusy(true)
    try {
      const s = await scanFoodBarcode()
      if (s) onCode(s.code, s.format)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const fromPicture = async () => {
    const picture = await askPhoto('files', here.pathname + here.search)
    if (!picture) return
    setBusy(true)
    const s = await foodBarcodeIn(picture).catch(() => null)
    setBusy(false)
    if (s) onCode(s.code, s.format)
    else toast(t('No barcode found in that picture. Try one where it is sharp and upright.'))
  }
  const camera = canScan()
  return { camera, busy, read: () => void (camera ? scan() : fromPicture()) }
}
