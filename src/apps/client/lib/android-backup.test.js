// Android's cloud backup (Auto Backup) skips an app's whole backup once it passes 25 MB. The
// local copies of the photos and videos of custom exercises (lib/media-store-fs.ts, the files
// directory's opengym-media/) would take the app's save down with them, so both rule files
// leave that folder out of the cloud backup — and the manifest has to point at them, or neither
// applies. A device-to-device transfer keeps it. The session token for the
// server (forklift-token.json, and opengym-remote.json up to v0.65) stays out of both: a backup is no place for a credential.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const read = p => readFileSync(new URL('../../android/app/src/main/' + p, import.meta.url), 'utf8')
const manifest = read('AndroidManifest.xml')
const legacy = read('res/xml/backup_rules.xml')
const modern = read('res/xml/data_extraction_rules.xml')
const EXCLUDE = /<exclude\s+domain="file"\s+path="opengym-media\/"\s*\/>/

describe('Android backup rules', () => {
  it('the manifest names both rule files', () => {
    expect(manifest).toMatch(/android:fullBackupContent="@xml\/backup_rules"/)
    expect(manifest).toMatch(/android:dataExtractionRules="@xml\/data_extraction_rules"/)
    expect(manifest).toMatch(/android:allowBackup="true"/)
  })

  it('both leave the media folder out of the cloud backup', () => {
    expect(legacy).toMatch(/<full-backup-content>[\s\S]*<\/full-backup-content>/)
    expect(legacy).toMatch(EXCLUDE)
    const cloud = modern.match(/<cloud-backup>([\s\S]*?)<\/cloud-backup>/)?.[1] || ''
    expect(cloud).toMatch(EXCLUDE)
    // An <include> would turn either list into an allowlist and drop everything else.
    expect(legacy).not.toMatch(/<include/)
    expect(modern).not.toMatch(/<include/)
    // Device transfer takes everything but the token, the gym reminder's places, the three
    // health files and the scale.
    const transfer = modern.match(/<device-transfer>([\s\S]*?)<\/device-transfer>/)?.[1] || ''
    expect(transfer).not.toMatch(EXCLUDE)
    expect(transfer.match(/<exclude/g)).toHaveLength(13)
  })

  it('the gym reminder\'s places (#614) never leave the phone: out of every backup and transfer', () => {
    const GYMS = /<exclude\s+domain="sharedpref"\s+path="opengym_gym_reminder\.xml"\s*\/>/
    expect(legacy).toMatch(GYMS)
    expect(modern.match(/<cloud-backup>([\s\S]*?)<\/cloud-backup>/)?.[1]).toMatch(GYMS)
    expect(modern.match(/<device-transfer>([\s\S]*?)<\/device-transfer>/)?.[1]).toMatch(GYMS)
  })

  it('the token is left out of every backup and transfer', () => {
    for (const name of ['forklift-token', 'opengym-remote']) for (const ext of ['', '.next']) {
      const token = new RegExp(`<exclude domain="file" path="${name}${ext.replace('.', '\\.')}\\.json" />`, 'g')
      expect(legacy.match(token)).toHaveLength(1)
      expect(modern.match(token)).toHaveLength(2)
    }
    expect(readFileSync(new URL('./remote.ts', import.meta.url), 'utf8')).toMatch(/TOKEN_FILE = 'forklift-token\.json'/)
  })

  it('what was read from Health Connect stays on this phone: out of every backup and transfer', () => {
    const HEALTH = /<exclude\s+domain="file"\s+path="opengym-health\.json"\s*\/>/
    expect(legacy).toMatch(HEALTH)
    expect(modern.match(/<cloud-backup>([\s\S]*?)<\/cloud-backup>/)?.[1]).toMatch(HEALTH)
    expect(modern.match(/<device-transfer>([\s\S]*?)<\/device-transfer>/)?.[1]).toMatch(HEALTH)
    // the file name the page writes
    const js = readFileSync(new URL('./health-sync.ts', import.meta.url), 'utf8')
    expect(js).toMatch(/HEALTH_FILE = 'opengym-health\.json'/)
  })

  it('sending Health Connect to the server is asked for again on a new phone', () => {
    const UPLOAD = /<exclude\s+domain="file"\s+path="forklift-health-upload\.json"\s*\/>/
    expect(legacy).toMatch(UPLOAD)
    expect(modern.match(/<cloud-backup>([\s\S]*?)<\/cloud-backup>/)?.[1]).toMatch(UPLOAD)
    expect(modern.match(/<device-transfer>([\s\S]*?)<\/device-transfer>/)?.[1]).toMatch(UPLOAD)
    expect(readFileSync(new URL('./health-upload.ts', import.meta.url), 'utf8')).toMatch(/UPLOAD_FILE = 'forklift-health-upload\.json'/)
  })

  it('which scale is yours stays on this phone', () => {
    const SCALE = /<exclude domain="file" path="forklift-scale\.json" \/>/g
    expect(legacy.match(SCALE)).toHaveLength(1)
    expect(modern.match(SCALE)).toHaveLength(2)
    expect(readFileSync(new URL('./scale.ts', import.meta.url), 'utf8')).toMatch(/SCALE_FILE = 'forklift-scale\.json'/)
  })

  it('the heart rate read back from the server stays on this phone', () => {
    const HEART = /<exclude domain="file" path="forklift-heart\.json" \/>/g
    expect(legacy.match(HEART)).toHaveLength(1)
    expect(modern.match(HEART)).toHaveLength(2)
    expect(readFileSync(new URL('./heart-kept.ts', import.meta.url), 'utf8')).toMatch(/FILE = 'forklift-heart\.json'/)
  })

  it('nor does the second file each of them is saved through', () => {
    for (const name of ['opengym-health', 'forklift-health-upload', 'forklift-scale', 'forklift-heart']) {
      const next = new RegExp(`<exclude domain="file" path="${name}\\.next\\.json" />`, 'g')
      expect(legacy.match(next)).toHaveLength(1)
      expect(modern.match(next)).toHaveLength(2)
    }
  })

  it('no comment carries a double dash, which breaks the Android build (v1.3.6)', () => {
    for (const xml of [legacy, modern, manifest]) {
      for (const c of xml.match(/<!--([\s\S]*?)-->/g) || []) expect(c.slice(4, -3)).not.toContain('--')
    }
  })
})

// The backup-folder plugin deletes and writes only the app's own dated copies (#161): the native
// rule has to be the same one lib/mobile.ts names them by, or a prune would miss its own files.
describe('BackupFolderPlugin', () => {
  const src = readFileSync(new URL('../../android/app/src/main/java/io/github/effcamp/forklift/BackupFolderPlugin.java', import.meta.url), 'utf8')
  it('names the same backup files as lib/mobile.ts, and checks the folder grant before writing or pruning', () => {
    const java = /BACKUP_NAME = Pattern\.compile\("(.+)"\);/.exec(src)[1].replace(/\\\\/g, '\\')
    const js = /const AUTO_BACKUP_NAME = \/(.+)\//.exec(readFileSync(new URL('./mobile.ts', import.meta.url), 'utf8'))[1]
    expect('^' + java + '$').toBe(js)
    for (const m of ['write', 'prune']) {
      const body = src.slice(src.indexOf(`public void ${m}(`), src.indexOf('io.execute', src.indexOf(`public void ${m}(`)))
      expect(body, m).toContain('held(tree)')
    }
    expect(src).not.toMatch(/Pattern\.compile\(pattern\)/)
  })
})
