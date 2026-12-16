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
