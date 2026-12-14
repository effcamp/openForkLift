// The status bar (and on Android the navigation bar) draws on top of the page: Android 15 runs the
// page edge to edge, iOS always does. The icons are white unless the native side is told the page
// is light, and on the light theme the clock and the battery all but vanished on #f2f2f7. App.jsx
// calls this with every theme it resolves to. Android: BarIconsPlugin.java flips the icons dark on
// light and back (from Android 15, where the page is under the bars). iOS: Capacitor's own
// SystemBars plugin does the same for the status bar.
import type { SystemBarsStyle } from '@capacitor/core'
import { MOBILE } from './mobile.ts'

// Registered once, and kept inside an object: a Capacitor plugin proxy answers `then` with a native
// call that never settles, so a promise resolved with the bare proxy would hang (the Coach hang, #42).
interface Bars {
  setLight(light: boolean): Promise<void>
  setAccent?(accent: string): Promise<void>
}
let pluginP: Promise<Bars | null> | null = null
const barsPlugin = (): Promise<Bars | null> =>
  pluginP ||
  (pluginP = (async () => {
    if (!MOBILE) return null
    const { Capacitor, registerPlugin, SystemBars } = await import('@capacitor/core')
    const platform = Capacitor.getPlatform()
    if (platform === 'android') {
      const icons = registerPlugin<{
        setStyle(o: { light: boolean }): Promise<void>
        setAccent(o: { accent: string }): Promise<void>
      }>('BarIcons')
      return {
        setLight: (light: boolean) => icons.setStyle({ light }),
        setAccent: (accent: string) => icons.setAccent({ accent })
      }
    }
    if (platform === 'ios' && SystemBars) {
      return {
        setLight: (light: boolean) => SystemBars.setStyle({ style: (light ? 'LIGHT' : 'DARK') as SystemBarsStyle })
      }
    }
    return null
  })().catch(() => null))

let last: boolean | null = null
export async function setSystemBarsLight(lightIn: unknown): Promise<void> {
  const light = !!lightIn

  if (last === light) return
  last = light
  try {
    const p = await barsPlugin()
    if (p) await p.setLight(light)
  } catch {
    // An older APK without the plugin: the bars stay as they were.
  }
}

// The accent for what Android draws itself on top of the page: the text selection handles and a
// native field's caret (#980; BarIconsPlugin.setAccent, AccentTheme.java). A preset key or the
// user's own '#rrggbb'. iOS takes the page's caret-color and ::selection as they are.
let lastAccent: string | null = null
export async function setSystemAccent(accent: unknown): Promise<void> {
  if (typeof accent !== 'string' || lastAccent === accent) return
  lastAccent = accent
  try {
    const p = await barsPlugin()
    if (p?.setAccent) await p.setAccent(accent)
  } catch {
    // An APK from before setAccent: the handles keep the theme's green.
  }
}
