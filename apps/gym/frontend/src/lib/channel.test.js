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
    const { getChannel } = await import('./channel.js')
    expect(await getChannel()).toBe('sideload')
  })

  it('the Google Play build says "play"', async () => {
    h.answer = { channel: 'play' }
    const { getChannel } = await import('./channel.js')
    expect(await getChannel()).toBe('play')
  })

  it('the F-Droid build is updated by F-Droid and has no native scanner', async () => {
    h.answer = { channel: 'fdroid' }
    const { getChannel, nativeScanner, gymReminderBuilt } = await import('./channel.js')
    expect(await getChannel()).toBe('fdroid')
    expect(await nativeScanner()).toBe(false)
    expect(await gymReminderBuilt()).toBe(true)
  })

  it('openGym Offline is updated by nobody, scans like F-Droid and sets the offline flag', async () => {
    h.answer = { channel: 'offline' }
    const { getChannel, nativeScanner, initBuildCaps } = await import('./channel.js')
    const caps = await import('./build-caps.js')
    expect(await getChannel()).toBe('offline')
    expect(await nativeScanner()).toBe(false)
    expect(await initBuildCaps()).toBe(true)
    expect(caps.offlineBuild()).toBe(true)
    caps.setOfflineBuild(false)
  })

  it('the APK and the Play build scan with ML Kit', async () => {
    let m = await import('./channel.js')
    expect(await m.nativeScanner()).toBe(true)
    vi.resetModules()
    h.answer = { channel: 'play' }
    m = await import('./channel.js')
    expect(await m.nativeScanner()).toBe(true)
  })

  it('an older APK without the plugin is a sideloaded one', async () => {
    h.fail = true
    const { getChannel } = await import('./channel.js')
    expect(await getChannel()).toBe('sideload')
  })

  it('the iPhone app is the App Store\'s', async () => {
    h.platform = 'ios'
    const { getChannel } = await import('./channel.js')
    expect(await getChannel()).toBe('appstore')
  })

  it('the gym reminder is there unless the build left background location out', async () => {
    let m = await import('./channel.js')
    expect(await m.gymReminderBuilt()).toBe(true)
    vi.resetModules()
    h.answer = { channel: 'play', backgroundLocation: false }
    m = await import('./channel.js')
    expect(await m.getChannel()).toBe('play')
    expect(await m.gymReminderBuilt()).toBe(false)
    vi.resetModules()
    h.fail = true
    m = await import('./channel.js')
    expect(await m.gymReminderBuilt()).toBe(true)
  })

  it('only a release APK is held to https (BuildConfig.DEBUG false); debug, old and unknown builds are not', async () => {
    h.answer = { channel: 'sideload', debug: false }
    let m = await import('./channel.js')
    expect(await m.httpsOnlyBuild()).toBe(true)
    vi.resetModules()
    h.answer = { channel: 'sideload', debug: true }
    m = await import('./channel.js')
    expect(await m.httpsOnlyBuild()).toBe(false)
    vi.resetModules()
    h.answer = { channel: 'sideload' }
    m = await import('./channel.js')
    expect(await m.httpsOnlyBuild()).toBe(false)
    vi.resetModules()
    h.fail = true
    m = await import('./channel.js')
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

  it('no flavour carries an updater or the permission to install apps', async () => {
    const { readFileSync, existsSync } = await import('node:fs')
    const app = new URL('../../android/app/', import.meta.url)
    const gradle = readFileSync(new URL('build.gradle', app), 'utf8')
    expect(gradle).toMatch(/play \{[\s\S]*?buildConfigField "String", "CHANNEL", '"play"'/)
    const main = readFileSync(new URL('src/main/AndroidManifest.xml', app), 'utf8')
    expect(main).not.toContain('REQUEST_INSTALL_PACKAGES')
    for (const flavour of ['main', 'sideload', 'play', 'fdroid', 'offline']) {
      const dir = new URL(`src/${flavour}/`, app)
      expect(existsSync(new URL('java/io/github/effcamp/forklift/InstallPlugin.java', dir))).toBe(false)
      const manifest = new URL('AndroidManifest.xml', dir)
      if (existsSync(manifest)) expect(readFileSync(manifest, 'utf8')).not.toContain('REQUEST_INSTALL_PACKAGES')
      const plugins = new URL('java/io/github/effcamp/forklift/FlavorPlugins.java', dir)
      if (existsSync(plugins)) expect(readFileSync(plugins, 'utf8')).not.toContain('InstallPlugin')
    }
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
    expect(gradle).toContain("exclude module: 'capacitor-mlkit-barcode-scanning'")
    expect(gradle).not.toContain('google-services')
    // The watch links are gone (they pulled in Play services and Garmin's closed SDK).
    expect(gradle).not.toMatch(/play-services-wearable|connectiq/)
    expect(existsSync(new URL('src/gms/', app))).toBe(false)
    expect(existsSync(new URL('src/ciq/', app))).toBe(false)
    const fd = new URL('src/fdroid/java/io/github/effcamp/forklift/', app)
    for (const f of ['FlavorPlugins.java', 'AnimationPacksPlugin.java']) {
      const src = readFileSync(new URL(f, fd), 'utf8')
      expect(src).not.toMatch(/import com\.google|InstallPlugin/)
    }
    const manifest = readFileSync(new URL('src/fdroid/AndroidManifest.xml', app), 'utf8')
    expect(manifest).toMatch(/mlkit\.vision\.DEPENDENCIES" tools:node="remove"/)
  })
})
