// The entry point. Temporal comes first (lib/time.ts): current WebViews and browsers have it built
// in, and only where it is missing is temporal-polyfill fetched and installed. The app loads after
// it, so no module that reads a date runs without it (a static import of the app here would run
// beside this module's own await, not after it).
// The Coach's styles stay in the main stylesheet, in the place they always had (before
// index.css), although their screens are now loaded on demand (App.jsx).
import './coach.css'
import './index.css'

if (!('Temporal' in globalThis)) await import('temporal-polyfill/global')
await import('./start.jsx')
