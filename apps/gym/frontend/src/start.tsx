// The app itself, started by main.ts once Temporal is there.
import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import App from './App.tsx'
import { MOBILE } from './lib/mobile.ts'
import { useStore } from './store/useStore.ts'
import { queryClient, startQuerySync } from './lib/query.ts'
import { startMediaSync } from './lib/media-sync.ts'
import { startNativeKeyboard } from './lib/native-keyboard.ts'
import { registerDailyFormSource } from './lib/daily-form.ts'
// The Coach's styles stay in the main stylesheet, in the place they always had (before
// index.css), although their screens are now loaded on demand (App.tsx).
import './coach.css'
import './index.css'
import { handOverFromLaunchScreen } from './lib/boot.ts'
import { guardFocusZoom } from './lib/viewport-zoom.ts'
import { startNetLog } from './lib/net-log.ts'
import { applyDisplay } from './lib/display-prefs.ts'

handOverFromLaunchScreen()

// App.tsx restores per-route scroll itself; the browser's own attempt races it.
if ('scrollRestoration' in history) history.scrollRestoration = 'manual'

// The web build lets people pinch to zoom; on iOS a focused small field must not zoom the page.
if (!MOBILE) guardFocusZoom()

// Settings → Look & Home → Motion and Text size, before anything draws.
applyDisplay()

// Settings → About → Network log (lib/net-log.ts): from the very first request on.
if (MOBILE) startNetLog()

// TRIAL (#102): lets scripts/data-layer-browser-bench.mjs time an edit in a real build.
if (import.meta.env.VITE_DATA_BENCH === '1') Object.assign(window, { __store: useStore })

// What the server answered, kept in step with the account and the connection (lib/query.ts).
startQuerySync(useStore)

// TanStack Query's panel, in the dev server only and only when asked (VITE_QUERY_DEVTOOLS=1 in
// .env.local): its button sits over the tab bar. A build has neither the panel nor its code.
const QueryDevtools =
  import.meta.env.DEV && import.meta.env.VITE_QUERY_DEVTOOLS === '1'
    ? lazy(() => import('@tanstack/react-query-devtools').then(m => ({ default: m.ReactQueryDevtools })))
    : null

const render = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <App />
        {QueryDevtools && (
          <Suspense fallback={null}>
            <QueryDevtools />
          </Suspense>
        )}
      </QueryClientProvider>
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
