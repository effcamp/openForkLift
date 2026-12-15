// Who installs the updates: the sideloaded APK updates itself, Google Play and the App Store do it
// for their builds. The updater must never show in a store build (Play does not allow it).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  vi.stubEnv('VITE_MOBILE', '1')
  return { platform: 'android', answer: { channel: 'sideload' }, fail: false }
})

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => h.platform },
  registerPlugin: () => new Proxy({}, {
    get: (_, prop) => prop === 'then' ? undefined : async () => {
      if (h.fail) throw new Error('"Channel" plugin is not implemented on android')
      return h.answer
    },
  }),
}))

beforeEach(() => {
  vi.resetModules()
  h.platform = 'android'
  h.answer = { channel: 'sideload' }
  h.fail = false
})

describe('install channel', () => {
  it('the sideloaded APK says "sideload"', async () => {
    const { getChannel } = await import('./channel.ts')
    expect(await getChannel()).toBe('sideload')
  })

  it('the Google Play build says "play"', async () => {
    h.answer = { channel: 'play' }
    const { getChannel } = await import('./channel.ts')
    expect(await getChannel()).toBe('play')
  })

  it('the F-Droid build is updated by F-Droid', async () => {
    h.answer = { channel: 'fdroid' }
    const { getChannel } = await import('./channel.ts')
    expect(await getChannel()).toBe('fdroid')
  })

  it('there is no offline build any more: a shell that says so counts as sideloaded', async () => {
    h.answer = { channel: 'offline' }
    const { getChannel } = await import('./channel.ts')
    expect(await getChannel()).toBe('sideload')
    const { readFileSync, existsSync } = await import('node:fs')
    const app = new URL('../../android/app/', import.meta.url)
    expect(readFileSync(new URL('build.gradle', app), 'utf8')).not.toMatch(/offline \{/)
    expect(existsSync(new URL('src/offline/', app))).toBe(false)
  })

  it('an older APK without the plugin is a sideloaded one', async () => {
    h.fail = true
    const { getChannel } = await import('./channel.ts')
    expect(await getChannel()).toBe('sideload')
  })

  it('only a release APK is held to https (BuildConfig.DEBUG false); debug, old and unknown builds are not', async () => {
    h.answer = { channel: 'sideload', debug: false }
    let m = await import('./channel.ts')
    expect(await m.httpsOnlyBuild()).toBe(true)
    vi.resetModules()
    h.answer = { channel: 'sideload', debug: true }
    m = await import('./channel.ts')
    expect(await m.httpsOnlyBuild()).toBe(false)
    vi.resetModules()
    h.answer = { channel: 'sideload' }
    m = await import('./channel.ts')
    expect(await m.httpsOnlyBuild()).toBe(false)
    vi.resetModules()
    h.fail = true
    m = await import('./channel.ts')
    expect(await m.httpsOnlyBuild()).toBe(false)
  })

  it('a release build allows no cleartext; only the debug build does', async () => {
    const { readFileSync } = await import('node:fs')
    const main = readFileSync(new URL('../../android/app/src/main/res/xml/network_security_config.xml', import.meta.url), 'utf8')
    const debug = readFileSync(new URL('../../android/app/src/debug/res/xml/network_security_config.xml', import.meta.url), 'utf8')
    expect(main).toMatch(/<base-config cleartextTrafficPermitted="false">/)
    expect(main).not.toMatch(/cleartextTrafficPermitted="true"/)
    expect(debug).toMatch(/<base-config cleartextTrafficPermitted="true">/)
  })

  it('only the sideloaded APK carries an updater and the permission to install apps (#272)', async () => {
    const { readFileSync, readdirSync, existsSync } = await import('node:fs')
    const app = new URL('../../android/app/', import.meta.url)
    const gradle = readFileSync(new URL('build.gradle', app), 'utf8')
    expect(gradle).toMatch(/play \{[\s\S]*?buildConfigField "String", "CHANNEL", '"play"'/)
    const holds = flavour => {
      const dir = new URL(`src/${flavour}/`, app)
      return readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter(e => e.isFile() && /\.(java|xml)$/.test(e.name))
        .some(e => /REQUEST_INSTALL_PACKAGES|UPDATE_PACKAGES_WITHOUT_USER_ACTION|PackageInstaller|AppUpdatePlugin/.test(readFileSync(`${e.parentPath}/${e.name}`, 'utf8')))
    }
    expect(existsSync(new URL('src/sideload/AndroidManifest.xml', app))).toBe(true)
    expect(['main', 'sideload', 'play', 'fdroid'].filter(holds)).toEqual(['sideload'])
  })

  it('updates come from this repository only', async () => {
    const { readFileSync } = await import('node:fs')
    const updater = readFileSync(new URL('./app-update.ts', import.meta.url), 'utf8')
    expect(updater).toContain("'https://github.com/effcamp/openForkLift/releases/download'")
    expect(updater).not.toMatch(/DuarteSantos/i)
  })

  it('the F-Droid flavour carries nothing from Google Play services', async () => {
    const { readFileSync, existsSync } = await import('node:fs')
    const app = new URL('../../android/app/', import.meta.url)
    const gradle = readFileSync(new URL('build.gradle', app), 'utf8')
    expect(gradle).toMatch(/fdroid \{[\s\S]*?buildConfigField "String", "CHANNEL", '"fdroid"'/)
    // Play services only per flavour, never for every build.
    for (const line of gradle.split('\n')) {
      if (/com\.google\.android\.(gms|play)/.test(line)) expect(line).toMatch(/^\s*(\/\/|sideloadImplementation|playImplementation)/)
    }
    // The code scanner is zxing-cpp in every build; Google's ML Kit is gone (lib/scan.ts).
    expect(gradle).toMatch(/^\s*implementation "io\.github\.zxing-cpp:android:/m)
    expect(gradle).not.toMatch(/mlkit/i)
    for (const f of ['../capacitor.settings.gradle', 'capacitor.build.gradle']) expect(readFileSync(new URL(f, app), 'utf8')).not.toMatch(/mlkit/)
    expect(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).not.toMatch(/mlkit/)
    expect(gradle).not.toContain('google-services')
    // The watch links are gone (they pulled in Play services and Garmin's closed SDK).
    expect(gradle).not.toMatch(/play-services-wearable|connectiq/)
    expect(existsSync(new URL('src/gms/', app))).toBe(false)
    expect(existsSync(new URL('src/ciq/', app))).toBe(false)
    const fd = new URL('src/fdroid/java/io/github/effcamp/forklift/', app)
    for (const f of ['FlavorPlugins.java']) {
      const src = readFileSync(new URL(f, fd), 'utf8')
      expect(src).not.toMatch(/import com\.google|InstallPlugin/)
    }
    const manifest = readFileSync(new URL('src/main/AndroidManifest.xml', app), 'utf8')
    expect(manifest).not.toMatch(/mlkit/)
    expect(manifest).toMatch(/android:name="\.ScanActivity"\s+android:exported="false"/)
  })
})
