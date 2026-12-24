// What the Android app may ask for (security cleanup, PR #5 item 10): no location of any kind, no
// microphone and no NFC. The camera stays (barcodes, the check-in card), and so do notifications
// and the Health Connect permissions. Checked in the release's manifest and the debug build's.
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'

const src = new URL('../../android/app/src/', import.meta.url)
const manifests = readdirSync(src).map(d => new URL(`${d}/AndroidManifest.xml`, src)).filter(existsSync)
const BANNED = ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'ACCESS_BACKGROUND_LOCATION', 'FOREGROUND_SERVICE_LOCATION', 'RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS', 'android.permission.NFC']

describe('Android permissions', () => {
  it('no manifest asks for location, the microphone or NFC', () => {
    expect(manifests.length).toBeGreaterThan(0)
    for (const m of manifests) {
      const xml = readFileSync(m, 'utf8')
      for (const p of BANNED) expect(xml, `${m.pathname} ${p}`).not.toMatch(new RegExp(`uses-permission[^>]*${p.replace(/\./g, '\\.')}"`))
      expect(xml).not.toContain('android.nfc.action')
      expect(xml).not.toContain('foregroundServiceType="location"')
    }
  })

  // The body scale (lib/scale.ts): "nearby devices", never location, and only the debug build pretends.
  it('looks for a scale without saying where the phone is', () => {
    const xml = readFileSync(new URL('main/AndroidManifest.xml', src), 'utf8')
    const scan = xml.match(/<uses-permission[^>]*BLUETOOTH_SCAN"[^>]*>/)?.[0]
    expect(scan).toContain('android:usesPermissionFlags="neverForLocation"')
    expect(xml).toMatch(/<uses-permission[^>]*BLUETOOTH_CONNECT"/)
    expect(xml).toMatch(/<uses-feature[^>]*bluetooth_le"[^>]*required="false"/)
    // Up to Android 11 Bluetooth needs location, so there it is not asked for at all.
    expect(xml).not.toMatch(/android\.permission\.BLUETOOTH"|BLUETOOTH_ADMIN|BLUETOOTH_ADVERTISE/)
  })

  it('has the pretend scale and tape in the debug build only', () => {
    const files = readdirSync(src, { recursive: true }).map(String).filter(f => /Fake(Scale|Tape)/.test(f))
    expect(files.length).toBeGreaterThan(0)
    for (const f of files) expect(f).toMatch(/^debug\//)
    const pretends = d => readFileSync(new URL(`${d}/java/io/github/effcamp/forklift/scale/ScaleRadios.java`, src), 'utf8').match(/Fake(Scale|Tape)/) !== null
    expect(pretends('debug')).toBe(true)
    expect(pretends('release')).toBe(false)
  })

  // openScale has one permission for both, so only the code can promise that nothing there is changed.
  it('only reads what openScale has', () => {
    const xml = readFileSync(new URL('main/AndroidManifest.xml', src), 'utf8')
    const java = readFileSync(new URL('main/java/io/github/effcamp/forklift/OpenScalePlugin.java', src), 'utf8')
    for (const app of ['com.health.openscale', 'com.health.openscale.oss']) {
      expect(xml).toContain(`<uses-permission android:name="${app}.READ_WRITE_DATA" />`)
      expect(xml).toContain(`<package android:name="${app}" />`)
      expect(java).toContain(`"${app}"`)
    }
    expect(java).toContain('getContentResolver().query(')
    expect(java).not.toMatch(/\.(insert|bulkInsert|update|delete|call|applyBatch|openOutputStream|acquireContentProviderClient)\(/)
  })

  it('keeps the camera', () => {
    expect(readFileSync(new URL('main/AndroidManifest.xml', src), 'utf8')).toContain('android.permission.CAMERA')
  })

  // Capacitor has the camera app write a photo to the app's Pictures folder; when the file provider
  // does not cover it, `<input capture>` quietly opens the photo picker instead.
  it('lets the camera app hand over a photo', () => {
    expect(readFileSync(new URL('main/res/xml/file_paths.xml', src), 'utf8')).toMatch(/<external-files-path [^>]*path="Pictures\/"/)
  })

  // Android 14+ lists an app in Health Connect, and so lets it ask, only with the
  // VIEW_PERMISSION_USAGE alias in the HEALTH_PERMISSIONS category; 0.1.0 shipped without it.
  it('can be found in Health Connect', () => {
    const xml = readFileSync(new URL('main/AndroidManifest.xml', src), 'utf8')
    const alias = xml.match(/<activity-alias[^>]*START_VIEW_PERMISSION_USAGE[\s\S]*?<\/activity-alias>/)?.[0] ?? ''
    expect(alias).toContain('android.intent.action.VIEW_PERMISSION_USAGE')
    expect(alias).toContain('android.intent.category.HEALTH_PERMISSIONS')
    expect(xml).toContain('androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE')
    const asked = readFileSync(new URL('main/java/io/github/effcamp/forklift/HealthConnectPlugin.java', src), 'utf8')
      .match(/android\.permission\.health\.[A-Z_]+/g)
    expect(asked.length).toBeGreaterThan(0)
    for (const p of asked) expect(xml, p).toContain(`<uses-permission android:name="${p}" />`)
  })
})
