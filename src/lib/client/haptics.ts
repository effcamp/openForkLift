// A short buzz where the device can: the iPhone app's Taptic Engine (@capacitor/haptics), Android's
// navigator.vibrate; iOS Safari has neither and stays quiet.
// Kept to acknowledgements: a swipe crossing its commit point, a back swipe landing, a pull to refresh.
import { callNative, hasPlugin } from './native'

export function haptic(ms = 10) {
  try {
    if (hasPlugin('Haptics')) {
      // a light tap for the small acknowledgements, a medium one for a found barcode and the like
      void callNative('Haptics', 'impact', { style: ms >= 25 ? 'MEDIUM' : 'LIGHT' }).catch(() => {})
      return
    }
    if (typeof navigator !== 'undefined') navigator.vibrate?.(ms)
  } catch {
    // a browser that refuses: nothing to feel, nothing broken
  }
}
