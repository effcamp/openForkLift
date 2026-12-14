// The lib modules the MCP shares with the app read Vite's build flags from import.meta.env, which
// Vite replaces in the bundle and which is undefined under plain Node (frontend/src/types/env.d.ts).
interface ImportMetaEnv {
  readonly VITE_IMG_BASE?: string
  readonly VITE_GIF_BASE?: string
  readonly VITE_CLIP_EXT?: string
}
interface ImportMeta {
  readonly env?: ImportMetaEnv
}
