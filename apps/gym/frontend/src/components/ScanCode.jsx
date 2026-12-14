// Plan > Scan a QR code: the gym check-in's scanner (lib/scan.js: the app's own zxing-cpp scanner
// in the phone app, components/CameraScan.jsx with jsQR in a browser), pointed at openGym's
// own codes. What it read goes where a tap on the same link would go (lib/scan-route.js): a
// friend's routine to its preview. Anything else is shown back, so you can see what the camera
// actually saw.
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { scanCode, webScanner } from '../lib/scan.js'
import { routeScannedText, shownText } from '../lib/scan-route.js'
import { openRoutinePayload } from './RoutineShare.jsx'
import CameraScan from './CameraScan.jsx'

const ui = () => useUI.getState()

/** Sends what a scan read to its handler. Resolves the route it took (tests read it). */
export async function handleScannedText(text) {
  const route = routeScannedText(text)
  if (route.kind === 'routine-link') await openRoutinePayload(route.payload)
  else ui().toast(t('That’s not a ForkLift code: {0}', shownText(route.text) || '?'))
  return route
}

function scanErrorMessage(e) {
  const m = String(e && e.message)
  if (m === 'permission-denied') return t('Camera permission is needed to scan. Enable it in Settings.')
  if (m === 'unsupported') return t('Scanning is not available on this device.')
  return t('Could not start the scanner')
}

/** Opens the camera, reads one code and handles it. */
export async function scanQrCode() {
  const camera = () => ui().openSheet(close => <CameraScan importPhoto onImportError={msg => ui().toast(msg)} onCancel={close} onFound={code => { close(); handleScannedText(code?.value) }} />)
  if (await webScanner()) { camera(); return }
  try {
    const code = await scanCode()
    if (code) await handleScannedText(code.value)
  } catch (e) {
    ui().toast(scanErrorMessage(e))
  }
}
