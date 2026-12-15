// On the Android app the status bar icons stayed white on the light theme and could not be read
// (Android 15 draws the page under them). The page tells the native side which theme it resolved
// to; nothing else may hear about it, and an APK without the plugin must not break the theme.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { platform: 'android', calls: [], fail: false }
})

const pluginProxy = () => new Proxy({}, {
  get: (_, prop) => {
    if (prop === 'then') return () => new Promise(() => {})
    return async arg => {
      if (h.fail) throw new Error('"BarIcons" plugin is not implemented on android')
      h.calls.push([String(prop), arg])
    }
  },
})

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => h.platform },
  registerPlugin: () => pluginProxy(),
}))

beforeEach(() => {
  vi.resetModules()
  h.calls = []
  h.platform = 'android'
  h.fail = false
})

describe('system bars follow the theme on Android', () => {
  it('asks for dark icons on light and light icons on dark, once per change', async () => {
    const { setSystemBarsLight } = await import('./system-bars.ts')
    await setSystemBarsLight(true)
    await setSystemBarsLight(true)
    await setSystemBarsLight(false)
    expect(h.calls).toEqual([['setStyle', { light: true }], ['setStyle', { light: false }]])
  })

  it('stays quiet in a browser shell', async () => {
    h.platform = 'web'
    const { setSystemBarsLight } = await import('./system-bars.ts')
    await setSystemBarsLight(true)
    expect(h.calls).toEqual([])
  })

  it('an APK without the plugin is not an error', async () => {
    h.fail = true
    const { setSystemBarsLight } = await import('./system-bars.ts')
    await expect(setSystemBarsLight(true)).resolves.toBeUndefined()
  })

  it('the app sends every resolved theme, and the activity registers the plugin', () => {
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
    expect(app).toMatch(/function applyPrefs[\s\S]*?setSystemBarsLight\(de\.dataset\.theme === 'light'\)/)
    const dir = '../../android/app/src/main/java/io/github/effcamp/forklift/'
    const activity = readFileSync(new URL(dir + 'MainActivity.java', import.meta.url), 'utf8')
    const plugin = readFileSync(new URL(dir + 'BarIconsPlugin.java', import.meta.url), 'utf8')
    expect(activity).toMatch(/registerPlugin\(BarIconsPlugin\.class\);[\s\S]*super\.onCreate/)
    expect(plugin).toContain('@CapacitorPlugin(name = "BarIcons")')
    expect(plugin).toMatch(/setAppearanceLightStatusBars\(light\)/)
  })
})

describe('the accent reaches what Android draws itself (#980)', () => {
  it('the stylesheet colours the selection and the caret, and the app theme the native handles', () => {
    const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
    expect(css).toMatch(/::selection\{background:var\(--acc-line\)/)
    expect(css).toMatch(/caret-color:var\(--acc-ink\)/)
    const dir = '../../android/app/src/main/'
    const styles = readFileSync(new URL(dir + 'res/values/styles.xml', import.meta.url), 'utf8')
    const app = styles.match(/<style name="AppTheme\.NoActionBar"[\s\S]*?<\/style>/)[0]
    for (const k of ['colorAccent', 'colorControlActivated', 'android:colorControlActivated']) expect(app).toContain(`<item name="${k}">@color/accent</item>`)
    expect(app).toContain('<item name="android:textColorHighlight">@color/accent_highlight</item>')
    const colors = readFileSync(new URL(dir + 'res/values/colors.xml', import.meta.url), 'utf8')
    expect(colors).toContain('<color name="accent">#FFA3E635</color>')
  })
})
