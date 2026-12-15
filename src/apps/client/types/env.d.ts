// The build-time flags the app reads from import.meta.env (Vite replaces them in the bundle).
// Under plain Node (the MCP server and the API load some lib modules) import.meta.env is
// undefined, so a module the server loads reads it with `?.`.
interface ImportMetaEnv {
  /** '1' in the demo build (lib/demo.ts). */
  readonly VITE_DEMO?: string
  /** '1' in the phone build (pnpm build:mobile). */
  readonly VITE_MOBILE?: string
  /** '1' shows TanStack Query's panel in the dev server (start.tsx). */
  readonly VITE_QUERY_DEVTOOLS?: string
  /** Where the phone app looks for releases (lib/app-update.ts), to try an update without one. */
  readonly VITE_UPDATES_URL?: string
}

// The native bridge Capacitor puts on window before the app's script runs (absent in a browser).
interface Window {
  Capacitor?: {
    isNativePlatform?: () => boolean
    getPlatform?: () => string
  }
}

// The app's version, which Vite writes into the bundle (vite.config.js `define`).
declare const __APP_VERSION__: string

// Safari on iPhone and iPad says here whether the page runs as a home-screen web app.
interface Navigator {
  standalone?: boolean
}
