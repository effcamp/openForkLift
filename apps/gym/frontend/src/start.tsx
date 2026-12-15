// The app itself, started by main.jsx once Temporal is there.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { MOBILE } from './lib/mobile.ts'
import { useStore } from './store/useStore.ts'
import { startMediaSync } from './lib/media-sync.ts'
import { startNativeKeyboard } from './lib/native-keyboard.ts'
import { registerDailyFormSource } from './lib/daily-form.ts'
// The Coach's styles stay in the main stylesheet, in the place they always had (before
// index.css), although their screens are now loaded on demand (App.jsx).
import './coach.css'
import './index.css'
import { handOverFromLaunchScreen } from './lib/boot.ts'
import { guardFocusZoom } from './lib/viewport-zoom.ts'
import { startNetLog } from './lib/net-log.ts'
import { applyDisplay } from './lib/display-prefs.ts'

handOverFromLaunchScreen()

// App.jsx restores per-route scroll itself; the browser's own attempt races it.
if ('scrollRestoration' in history) history.scrollRestoration = 'manual'

// The web build lets people pinch to zoom; on iOS a focused small field must not zoom the page.
if (!MOBILE) guardFocusZoom()

// Settings → Look & Home → Motion and Text size, before anything draws.
applyDisplay()

// Settings → About → Network log (lib/net-log.ts): from the very first request on.
if (MOBILE) startNetLog()

const render = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
render()

// The photos and videos of custom exercises, in every build (the phone and the demo included):
// uploads of what the server lacks, the local clean-up, and the plan's files kept offline.
startMediaSync(useStore)

// Android 15 does not resize the page for the soft keyboard; the app says how much it covers and
// this keeps the focused field above it. Idle everywhere else.
startNativeKeyboard()
// The daily-form check-in feeds the automatic deload suggestion (lib/deload-cycle.ts).
registerDailyFormSource()

// Not in the mobile build: the native shell already serves everything from disk.
if (!MOBILE && 'serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {})
  // The plan's exercise media, kept by the worker for a workout opened without a network (#281).
  // It only fetches ahead while the page runs as the installed app; a tab keeps what it has shown.
  import('./lib/media-prefetch.ts').then(m => m.startMediaPrefetch(useStore)).catch(() => {})
}
