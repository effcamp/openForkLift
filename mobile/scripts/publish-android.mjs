// Writes what the app's updater reads (website/app/version.json) for a signed APK, and puts the APK
// next to it under the name the file points at. The website's deploy then carries both.
//   node mobile/scripts/publish-android.mjs <openNutrition-x.y.z.apk> [notes.json]
// notes.json: { "en": "…", "de": "…" } (what is new, a few short lines per language)
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const [apk, notesFile] = process.argv.slice(2)
if (!apk) {
  console.error('usage: node mobile/scripts/publish-android.mjs <apk> [notes.json]')
  process.exit(1)
}
const sdk = process.env.ANDROID_HOME ?? '/opt/android-sdk'
const bt = path.join(sdk, 'build-tools', readdirSync(path.join(sdk, 'build-tools')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop())
const badging = execFileSync(path.join(bt, 'aapt2'), ['dump', 'badging', apk], { encoding: 'utf8' })
const m = /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m.exec(badging)
const minSdk = Number(/^(?:sdkVersion|minSdkVersion):'(\d+)'/m.exec(badging)?.[1] ?? 0)
if (!m || m[1] !== 'ch.duartesantos.opennutrition') throw new Error('not an openNutrition APK')
// only a signed APK may be offered
execFileSync(path.join(bt, 'apksigner'), ['verify', apk], { stdio: 'ignore' })

const bytes = readFileSync(apk)
const name = `openNutrition-${m[3]}.apk`
const out = path.join(root, 'website/app')
mkdirSync(out, { recursive: true })
copyFileSync(apk, path.join(out, name))
const manifest = {
  android: {
    version: m[3],
    build: Number(m[2]),
    url: `https://opennutrition.ch/app/${name}`,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.length,
    minSdk,
    notes: notesFile ? JSON.parse(readFileSync(notesFile, 'utf8')) : {},
  },
}
writeFileSync(path.join(out, 'version.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log(manifest.android)
