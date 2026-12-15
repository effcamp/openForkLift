// The native shell this runs in, known at once: 'android', or null (the web, a test).
// Capacitor's native bridge puts window.Capacitor in place before the app's own script runs, so a
// route can decide on the first render, without waiting for the async import lib/mobile.ts uses.
export function platformNow(): 'android' | null {
  try {
    const p = (globalThis as { Capacitor?: { getPlatform?: () => string } }).Capacitor?.getPlatform?.()
    return p === 'android' ? p : null
  } catch {
    return null
  }
}
