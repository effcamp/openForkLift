// The build-time flags the app reads from import.meta.env (Vite replaces them in the bundle).
// Under plain Node (the MCP server and the API load some lib modules) import.meta.env is
// undefined, so a module the server loads reads it with `?.`.
interface ImportMetaEnv {
  /** '1' in the demo build (lib/demo.ts). */
  readonly VITE_DEMO?: string
  /** '1' in the phone build (pnpm build:mobile). */
  readonly VITE_MOBILE?: string
}

// The native bridge Capacitor puts on window before the app's script runs (absent in a browser).
interface Window {
  Capacitor?: {
    isNativePlatform?: () => boolean
    getPlatform?: () => string
  }
}
