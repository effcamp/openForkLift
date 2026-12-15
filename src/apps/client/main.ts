// The entry point. Temporal comes first (core/time.ts): current WebViews and browsers have it built
// in, and only where it is missing is temporal-polyfill fetched and installed. The app loads after
// it, so no module that reads a date runs without it (a static import of the app here would run
// beside this module's own await, not after it). The build preloads the app's chunks from
// index.html (vite.config.js, appPreload), so this costs no extra round trip.
import { hideBoot } from './lib/boot.ts'

// A script that dies before the app draws would otherwise leave the boot logo lifting forever.
window.addEventListener('error', hideBoot, { once: true })

if (!('Temporal' in globalThis)) await import('temporal-polyfill/global')
await import('./start.tsx')
