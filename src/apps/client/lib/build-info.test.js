// What the Android project says about the build: release or debug, and where updates come from.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { answer: {}, fail: false }
})

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => 'android' },
  registerPlugin: () => ({
    get: async () => {
      if (h.fail) throw new Error('"BuildInfo" plugin is not implemented on android')
      return h.answer
    },
  }),
}))

const app = new URL('../../android/app/', import.meta.url)
const read = path => readFileSync(new URL(path, app), 'utf8')

beforeEach(() => {
  vi.resetModules()
  h.fail = false
})

describe('the Android build', () => {
  it.each([
    ['a release APK', { debug: false }, false, true],
    ['a debug APK', { debug: true }, false, false],
    ['a build that does not say', {}, false, false],
    ['a shell without the plugin', {}, true, false],
  ])('%s: https only is %j', async (_, answer, fail, want) => {
    Object.assign(h, { answer, fail })
    const { httpsOnlyBuild } = await import('./build-info.ts')
    expect(await httpsOnlyBuild()).toBe(want)
  })

  it('a release build allows no cleartext; only the debug build does', () => {
    const main = read('src/main/res/xml/network_security_config.xml')
    expect(main).toMatch(/<base-config cleartextTrafficPermitted="false">/)
    expect(main).not.toMatch(/cleartextTrafficPermitted="true"/)
    expect(read('src/debug/res/xml/network_security_config.xml')).toMatch(/<base-config cleartextTrafficPermitted="true">/)
  })

  it('updates come from this repository only', () => {
    const updater = readFileSync(new URL('./app-update.ts', import.meta.url), 'utf8')
    expect(updater).toContain("'https://github.com/effcamp/openForkLift/releases/download'")
    expect(updater).not.toMatch(/DuarteSantos/i)
  })

  it('carries nothing from Google Play services', () => {
    const gradle = read('build.gradle')
    expect(gradle).not.toMatch(/com\.google\.android\.(gms|play)|mlkit|google-services/i)
    // The code scanner is zxing-cpp (lib/scan.ts), and only the app itself opens it.
    expect(gradle).toMatch(/^\s*implementation "io\.github\.zxing-cpp:android:/m)
    for (const f of ['../capacitor.settings.gradle', 'capacitor.build.gradle', 'src/main/AndroidManifest.xml']) expect(read(f)).not.toMatch(/mlkit/)
    expect(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).not.toMatch(/mlkit/)
    expect(read('src/main/AndroidManifest.xml')).toMatch(/android:name="\.ScanActivity"\s+android:exported="false"/)
  })
})
