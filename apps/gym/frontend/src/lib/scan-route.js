// What a scanned QR code is to openGym (Plan > Scan a QR code, components/ScanCode.jsx). Pure:
// the text in, which handler it goes to out.
//   { kind: 'routine-link', payload }  a friend's routine, <server>/#/r/... (lib/routine-link.js)
//   { kind: 'unknown', text }          anything else, shown back as it was read
import { routinePayloadFromUrl } from './routine-link.js'

export function routeScannedText(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return { kind: 'unknown', text: '' }
  const payload = routinePayloadFromUrl(text)
  if (payload) return { kind: 'routine-link', payload }
  return { kind: 'unknown', text }
}

/** The scanned text, short enough for a toast. */
export const shownText = (s, max = 80) => {
  const one = String(s || '').replace(/\s+/g, ' ').trim()
  return one.length > max ? one.slice(0, max - 1) + '…' : one
}
