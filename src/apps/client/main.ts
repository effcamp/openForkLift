// The entry point. Temporal comes first (core/time.ts): current WebViews and browsers have it built
// in, and only where it is missing is temporal-polyfill fetched and installed. The app loads after
// it, so no module that reads a date runs without it (a static import of the app here would run
// beside this module's own await, not after it). The build preloads the app's chunks from
// index.html (vite.config.js, appPreload), so this costs no extra round trip.
import { t } from '@forklift/core/i18n'
import { bootMessage, handOverFromLaunchScreen, hideBoot } from './lib/boot.ts'
import { startWithStoredCatalogue } from './lib/catalogue-store.ts'
import { onlyTab } from './lib/one-tab.ts'

// A script that dies before the app draws would otherwise leave the boot logo lifting forever.
window.addEventListener('error', hideBoot, { once: true })

/** Resolves once it is to be tried again. */
function cannotRead(): Promise<void> {
  handOverFromLaunchScreen()
  return new Promise(resolve => {
    bootMessage(
      t('ForkLift could not read your data'),
      t('It is still on this phone, and nothing was changed. Try again, or restart the phone first.'),
      { label: t('Try again'), press: resolve }
    )
  })
}

// In a browser, one tab at a time: another one that is open is asked about first.
if (import.meta.env.VITE_MOBILE !== '1') await onlyTab()

// The exercise catalogue a sync downloaded, when it is newer than the built-in one
// (lib/catalogue-store.ts): chosen before any module reads the catalogue.
await Promise.all(['Temporal' in globalThis ? null : import('temporal-polyfill/global'), startWithStoredCatalogue()])

// The phone's save is a file, read before the store is there (store/profile/loading.ts). One that is there and cannot
// be read is no empty phone: the app says so and starts with nothing of its own.
if (import.meta.env.VITE_MOBILE === '1') {
  const { loadSave } = await import('./store/profile/loading.ts')
  for (;;) {
    try {
      await loadSave()
      break
    } catch (e) {
      console.error('The save could not be read', e)
      await cannotRead()
    }
  }
}
await import('./start.tsx')
